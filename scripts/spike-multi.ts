import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import {
  RPC,
  TEE_ENDPOINT,
  fundFrom,
  loadWallet,
  makeProgram,
  poolPda,
  playerPda,
  randomId,
  seatPdas,
  tablePda,
} from "./lib/client";
import { teeConnection } from "./lib/auth";
import { delegateAll, initPermissions } from "./lib/setup";
import { PRICES } from "./lib/prices";

const ORACLE_QUEUE = "5hBR571xnXppuCPveTrctfTU7tJLSN94nq7kv7FRK5Tc";

async function withRetry<T>(fn: () => Promise<T>, attempts = 6): Promise<T> {
  let last: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (e) {
      last = e;
      await sleep(1500 + i * 1500);
    }
  }
  throw last;
}
const EMPTY = PublicKey.default;
const wallet = loadWallet();
const connection = new Connection(RPC, "confirmed");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// --- humans ---------------------------------------------------------------
const creator = Keypair.generate(); // seat 0, host
const guest = Keypair.generate(); // seat 1, claims by invite
await fundFrom(connection, wallet, creator.publicKey, 0.08);
await fundFrom(connection, wallet, guest.publicKey, 0.08);

const id = randomId();
const table = tablePda(id);
const seats = seatPdas(id);
const creatorProgram = makeProgram(connection, creator);

// --- 1. lobby: creator opens a table with seats 1-3 EMPTY -----------------
await creatorProgram.methods
  .createTable(id, [creator.publicKey, EMPTY, EMPTY, EMPTY], [1, 0, 0, 0])
  .signers([creator])
  .accounts({
    creator: creator.publicKey,
    pool: poolPda(),
    player: playerPda(creator.publicKey),
    table,
    seat0: seats[0],
    seat1: seats[1],
    seat2: seats[2],
    seat3: seats[3],
    systemProgram: (await import("./lib/client")).SYSTEM,
  })
  .rpc();
console.log("1. lobby table created", table.toBase58());

// --- 2. guest claims seat 1; a second claim must fail ---------------------
const guestProgram = makeProgram(connection, guest);
const claimSig = await guestProgram.methods
  .claimSeat(id, 1)
  .accounts({
    payer: guest.publicKey,
    table,
    seat: seats[1],
    player: playerPda(guest.publicKey),
    systemProgram: (await import("./lib/client")).SYSTEM,
  })
  .signers([guest])
  .rpc();
console.log("2. guest claimed seat 1:", claimSig);

let doubleClaimRejected = false;
try {
  const intruder = Keypair.generate();
  await fundFrom(connection, wallet, intruder.publicKey, 0.03);
  await makeProgram(connection, intruder).methods
    .claimSeat(id, 1)
    .accounts({
      payer: intruder.publicKey,
      table,
      seat: seats[1],
      player: playerPda(intruder.publicKey),
      systemProgram: (await import("./lib/client")).SYSTEM,
    })
    .signers([intruder])
    .rpc();
} catch {
  doubleClaimRejected = true;
}
console.log("   double-claim rejected:", doubleClaimRejected);

// --- 3. creator fills seats 2-3 with practice bots -------------------------
const bots = [Keypair.generate(), Keypair.generate()];
for (const [i, bot] of bots.entries()) {
  await creatorProgram.methods
    .fillSeat(id, i + 2, bot.publicKey)
    .accounts({ payer: creator.publicKey, table, seat: seats[i + 2] })
    .rpc();
  await fundFrom(connection, creator, bot.publicKey, 0.002).catch(() => {});
}
const authorities = [creator.publicKey, guest.publicKey, bots[0].publicKey, bots[1].publicKey];
console.log("3. seats 2-3 filled with bots");

// --- 4. delegate + permissions + VRF deal ----------------------------------
await delegateAll(connection, creator, id, [table, ...seats]);
const { connection: creatorTee } = await teeConnection(TEE_ENDPOINT, creator);
const teeProgram = makeProgram(creatorTee, creator);
await initPermissions(teeProgram, id, table, seats, authorities, creator);

const dealSig = await teeProgram.methods
  .deal(id, [...randomBytes(32)])
  .accounts({
    payer: creator.publicKey,
    table,
    seat0: seats[0],
    seat1: seats[1],
    seat2: seats[2],
    seat3: seats[3],
    price0: PRICES[0],
    price1: PRICES[1],
    price2: PRICES[2],
    price3: PRICES[3],
    oracleQueue: ORACLE_QUEUE,
  })
  .rpc();
console.log("4. deal requested", dealSig);

let deadline = 0;
for (let i = 0; i < 40; i++) {
  await sleep(500);
  const t = await teeProgram.account.table.fetch(table);
  if (t.state === 2) {
    deadline = Number(t.deadline);
    break;
  }
}
if (!deadline) throw new Error("table never went live");

// --- 5. privacy: guest reads own seat, cannot read creator's ----------------
const { connection: guestTee } = await teeConnection(TEE_ENDPOINT, guest);
const own = await guestTee.getAccountInfo(seats[1]);
const other = await guestTee.getAccountInfo(seats[0]);
console.log(`5. privacy: own seat ${own ? own.data.length : 0} bytes, other seat ${other ? "READABLE (FAIL)" : "empty (denied)"}`);

// --- 6. host offers a lot to the guest; guest accepts -----------------------
const { permissionPdaFromAccount, PERMISSION_PROGRAM_ID, EPHEMERAL_VAULT_ID, MAGIC_PROGRAM_ID } = await import(
  "@magicblock-labs/ephemeral-rollups-sdk"
);
const hostTeeProgram = makeProgram((await teeConnection(TEE_ENDPOINT, creator)).connection, creator);
const guestTeeProgram = makeProgram(guestTee, guest);
await withRetry(() =>
  hostTeeProgram.methods
    .makeOffer(id, 0, 1, 0, 0)
    .accounts({ payer: creator.publicKey, table, fromSeat: seats[0] })
    .signers([creator])
    .rpc(),
);
await withRetry(() =>
  guestTeeProgram.methods
    .acceptOffer(id, 0)
    .accounts({
      payer: guest.publicKey,
      table,
      seat0: seats[0],
      seat1: seats[1],
      seat2: seats[2],
      seat3: seats[3],
    })
    .signers([guest])
    .rpc(),
);
console.log("6. host→guest swap accepted");

// --- 7. bell, undelegate, settle ----------------------------------------------
await sleep(Math.max(0, deadline * 1000 - Date.now()) + 2500);
const ringSig = await withRetry(() => teeProgram.methods
  .ringBell()
  .accounts({
    payer: creator.publicKey,
    table,
    seat0: seats[0],
    seat1: seats[1],
    seat2: seats[2],
    seat3: seats[3],
    price0: PRICES[0],
    price1: PRICES[1],
    price2: PRICES[2],
    price3: PRICES[3],
    permission0: permissionPdaFromAccount(seats[0]),
    permission1: permissionPdaFromAccount(seats[1]),
    permission2: permissionPdaFromAccount(seats[2]),
    permission3: permissionPdaFromAccount(seats[3]),
    permissionProgram: PERMISSION_PROGRAM_ID,
    ephemeralVault: EPHEMERAL_VAULT_ID,
    magicProgram: MAGIC_PROGRAM_ID,
  })
  .rpc());
const settled = await teeProgram.account.table.fetch(table);
const winner = settled.winner as number;
const undelegateSig = await teeProgram.methods
  .undelegateTable(id)
  .accounts({ payer: creator.publicKey, table, seat0: seats[0], seat1: seats[1], seat2: seats[2], seat3: seats[3] })
  .rpc();
for (let i = 0; i < 30; i++) {
  await sleep(1000);
  if (await connection.getAccountInfo(table)) break;
}
const winnerAccount = authorities[winner];
const before = await connection.getBalance(winnerAccount);
const baseProgram = makeProgram(connection, wallet);
const settleSig = await baseProgram.methods
  .settle()
  .accounts({ payer: wallet.publicKey, table, winnerAccount, pool: poolPda() })
  .rpc();
const after = await connection.getBalance(winnerAccount);

const out = {
  table: table.toBase58(),
  tableId: id.toString(),
  claimSig,
  doubleClaimRejected,
  dealSig,
  ringSig,
  undelegateSig,
  settleSig,
  winner,
  winnerIsHuman: settled.isHuman[winner] === 1,
  delta: (after - before) / LAMPORTS_PER_SOL,
  roundSecs: Number(settled.deadline) - Number(settled.stateChangedAt),
};
fs.writeFileSync("docs/spike-multi.json", JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
if (!doubleClaimRejected) throw new Error("double claim was NOT rejected");
if (!own || other) throw new Error("privacy check failed");
