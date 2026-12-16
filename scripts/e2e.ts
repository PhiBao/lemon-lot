import { Connection, Keypair, LAMPORTS_PER_SOL } from "@solana/web3.js";
import { randomBytes } from "node:crypto";
import {
  RPC,
  TEE_ENDPOINT,
  fundFrom,
  loadWallet,
  makeProgram,
  poolPda,
  randomId,
} from "./lib/client";
import { teeConnection } from "./lib/auth";
import { createTable, delegateAll, initPermissions } from "./lib/setup";
import { PRICES } from "./lib/prices";

/**
 * Headless end-to-end: solo table, VRF deal, privacy, one swap, bell, settle.
 * Asserts the invariants the UI depends on. Exits non-zero on any failure.
 */
const ORACLE_QUEUE = "5hBR571xnXppuCPveTrctfTU7tJLSN94nq7kv7FRK5Tc";
const wallet = loadWallet();
const connection = new Connection(RPC, "confirmed");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const assert = (cond: unknown, msg: string) => {
  if (!cond) throw new Error(`ASSERT FAILED: ${msg}`);
};

async function withRetry<T>(fn: () => Promise<T>, attempts = 5): Promise<T> {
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

const creator = Keypair.generate();
await fundFrom(connection, wallet, creator.publicKey, 0.08);
const seats = [0, 1, 2, 3].map(() => Keypair.generate());
const authorities = seats.map((s) => s.publicKey);
const id = randomId();

const { table, seats: seatAccounts } = await createTable(connection, creator, id, authorities, [1, 0, 0, 0]);
await delegateAll(connection, creator, id, [table, ...seatAccounts]);
const { connection: creatorTee } = await teeConnection(TEE_ENDPOINT, creator);
const teeProgram = makeProgram(creatorTee, creator);
await initPermissions(teeProgram, id, table, seatAccounts, authorities, creator);

await withRetry(() =>
  teeProgram.methods
    .deal(id, [...randomBytes(32)])
    .accounts({
      payer: creator.publicKey,
      table,
      seat0: seatAccounts[0],
      seat1: seatAccounts[1],
      seat2: seatAccounts[2],
      seat3: seatAccounts[3],
      price0: PRICES[0],
      price1: PRICES[1],
      price2: PRICES[2],
      price3: PRICES[3],
      oracleQueue: ORACLE_QUEUE,
    })
    .rpc(),
);

// deal composition + privacy
let live: any = null;
for (let i = 0; i < 40; i++) {
  await sleep(600);
  const t = await teeProgram.account.table.fetch(table);
  if (t.state === 2) {
    live = t;
    break;
  }
}
assert(live, "table goes live");
const deadline = Number(live.deadline);
const roundSecs = deadline - Number(live.stateChangedAt);
assert(roundSecs <= 61 && roundSecs >= 55, `round is ~60s (got ${roundSecs})`);

const decoded = [];
for (let i = 0; i < 4; i++) {
  const { connection: tee } = await teeConnection(TEE_ENDPOINT, seats[i]);
  const info = await tee.getAccountInfo(seatAccounts[i]);
  assert(info, `seat ${i} readable by owner`);
  const seat = teeProgram.coder.accounts.decode("seat", info!.data);
  decoded.push(seat);
  const duds = seat.lots.filter((l: any) => !l.trueUnits.eq(l.units));
  assert(duds.length === 1, `seat ${i} has exactly one dud (got ${duds.length})`);
  assert(seat.lots.some((l: any) => l.asset === seat.corner), `seat ${i} holds its corner`);
  const other =
    i === 0
      ? await tee.getAccountInfo(seatAccounts[1])
      : await tee.getAccountInfo(seatAccounts[0]);
  assert(!other, `seat ${i} cannot read another seat`);
}
const assetCounts = [0, 0, 0, 0];
for (const s of decoded) for (const l of s.lots) assetCounts[l.asset]++;
assert(JSON.stringify(assetCounts) === "[4,4,4,4]", `16 lots balanced ${assetCounts}`);
console.log("deal + privacy OK");

// swap seat0 lot0 <-> seat1 lot0
const p0 = makeProgram((await teeConnection(TEE_ENDPOINT, seats[0])).connection, seats[0]);
const p1 = makeProgram((await teeConnection(TEE_ENDPOINT, seats[1])).connection, seats[1]);
const before0 = decoded[0].lots[0].asset;
const before1 = decoded[1].lots[0].asset;
await withRetry(() =>
  p0.methods.makeOffer(id, 0, 1, 0, 0).accounts({ payer: seats[0].publicKey, table, fromSeat: seatAccounts[0] }).signers([seats[0]]).rpc(),
);
await withRetry(() =>
  p1.methods
    .acceptOffer(id, 0)
    .accounts({ payer: seats[1].publicKey, table, seat0: seatAccounts[0], seat1: seatAccounts[1], seat2: seatAccounts[2], seat3: seatAccounts[3] })
    .signers([seats[1]])
    .rpc(),
);
const after0 = p0.coder.accounts.decode("seat", (await (await teeConnection(TEE_ENDPOINT, seats[0])).connection.getAccountInfo(seatAccounts[0]))!.data);
assert(after0.lots[0].asset === before1, "swap moved seat1 lot to seat0 (faces follow onchain)");
console.log("swap OK");

// bell + settle
await sleep(Math.max(0, deadline * 1000 - Date.now()) + 2500);
const sdk = await import("@magicblock-labs/ephemeral-rollups-sdk");
const ringSig = await withRetry(() =>
  teeProgram.methods
    .ringBell()
    .accounts({
      payer: creator.publicKey,
      table,
      seat0: seatAccounts[0],
      seat1: seatAccounts[1],
      seat2: seatAccounts[2],
      seat3: seatAccounts[3],
      price0: PRICES[0],
      price1: PRICES[1],
      price2: PRICES[2],
      price3: PRICES[3],
      permission0: sdk.permissionPdaFromAccount(seatAccounts[0]),
      permission1: sdk.permissionPdaFromAccount(seatAccounts[1]),
      permission2: sdk.permissionPdaFromAccount(seatAccounts[2]),
      permission3: sdk.permissionPdaFromAccount(seatAccounts[3]),
      permissionProgram: sdk.PERMISSION_PROGRAM_ID,
      ephemeralVault: sdk.EPHEMERAL_VAULT_ID,
      magicProgram: sdk.MAGIC_PROGRAM_ID,
    })
    .rpc(),
);
const settled = await teeProgram.account.table.fetch(table);
assert(settled.state === 3, "bell settles table state 3");
assert(settled.winner >= 0 && settled.winner < 4, "winner recorded");
const winner = settled.winner as number;
console.log(`bell OK winner=${winner} scores=${settled.scores.map((s: any) => s.toString()).join(",")}`);

await withRetry(() =>
  teeProgram.methods
    .undelegateTable(id)
    .accounts({ payer: creator.publicKey, table, seat0: seatAccounts[0], seat1: seatAccounts[1], seat2: seatAccounts[2], seat3: seatAccounts[3] })
    .rpc(),
);
for (let i = 0; i < 30; i++) {
  await sleep(1000);
  if (await connection.getAccountInfo(table)) break;
}
const winnerAccount = authorities[winner];
const before = await connection.getBalance(winnerAccount);
const poolBefore = await connection.getBalance(poolPda());
const baseProgram = makeProgram(connection, wallet);
await baseProgram.methods
  .settle()
  .accounts({ payer: wallet.publicKey, table, winnerAccount, pool: poolPda() })
  .rpc();
const after = await connection.getBalance(winnerAccount);
const poolAfter = await connection.getBalance(poolPda());
const paid = settled.isHuman[winner] === 1;
if (paid) {
  assert(Math.abs(after - before - 50_000_000) < 1_000, `human winner paid 0.05 SOL (delta ${(after - before) / LAMPORTS_PER_SOL})`);
} else {
  assert(Math.abs(poolAfter - poolBefore - 50_000_000) < 1_000, "bot win returned pot to pool");
}
let doubleSettleRejected = false;
try {
  await baseProgram.methods
    .settle()
    .accounts({ payer: wallet.publicKey, table, winnerAccount, pool: poolPda() })
    .rpc();
} catch {
  doubleSettleRejected = true;
}
assert(doubleSettleRejected, "second settle rejected");
console.log(`settle OK (winner human=${paid})`);
console.log("E2E PASS");
