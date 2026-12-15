import { Connection, Keypair, LAMPORTS_PER_SOL } from "@solana/web3.js";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import {
  RPC,
  TEE_ENDPOINT,
  fundFrom,
  loadWallet,
  makeProgram,
  randomId,
  seatPdas,
  tablePda,
} from "./lib/client";
import { teeConnection } from "./lib/auth";
import { createTable, delegateAll, initPermissions } from "./lib/setup";
import { PRICES } from "./lib/prices";

const ORACLE_QUEUE = "5hBR571xnXppuCPveTrctfTU7tJLSN94nq7kv7FRK5Tc";
const wallet = loadWallet();
const connection = new Connection(RPC, "confirmed");

const creator = Keypair.generate();
await fundFrom(connection, wallet, creator.publicKey, 0.06);
const seats = [0, 1, 2, 3].map(() => Keypair.generate());
const authorities = seats.map((s) => s.publicKey);
const id = randomId();
const { table, seats: seatAccounts } = await createTable(connection, creator, id, authorities, [1, 0, 0, 0]);
await delegateAll(connection, creator, id, [table, ...seatAccounts]);
const { connection: creatorTee } = await teeConnection(TEE_ENDPOINT, creator);
const teeProgram = makeProgram(creatorTee, creator);
await initPermissions(teeProgram, id, table, seatAccounts, authorities, creator);

await teeProgram.methods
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
  .rpc();

let deadline = 0;
for (let i = 0; i < 30; i++) {
  await new Promise((r) => setTimeout(r, 500));
  const t = await teeProgram.account.table.fetch(table);
  if (t.state === 2) {
    deadline = Number(t.deadline);
    break;
  }
}
await new Promise((r) => setTimeout(r, Math.max(0, deadline * 1000 - Date.now()) + 1500));

const ringSig = await teeProgram.methods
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
    permission0: (await import("@magicblock-labs/ephemeral-rollups-sdk")).permissionPdaFromAccount(seatAccounts[0]),
    permission1: (await import("@magicblock-labs/ephemeral-rollups-sdk")).permissionPdaFromAccount(seatAccounts[1]),
    permission2: (await import("@magicblock-labs/ephemeral-rollups-sdk")).permissionPdaFromAccount(seatAccounts[2]),
    permission3: (await import("@magicblock-labs/ephemeral-rollups-sdk")).permissionPdaFromAccount(seatAccounts[3]),
    permissionProgram: (await import("@magicblock-labs/ephemeral-rollups-sdk")).PERMISSION_PROGRAM_ID,
    ephemeralVault: (await import("@magicblock-labs/ephemeral-rollups-sdk")).EPHEMERAL_VAULT_ID,
    magicProgram: (await import("@magicblock-labs/ephemeral-rollups-sdk")).MAGIC_PROGRAM_ID,
  })
  .rpc();

const settled = await teeProgram.account.table.fetch(table);
const winner = settled.winner as number;

const undelegateSig = await teeProgram.methods
  .undelegateTable(id)
  .accounts({
    payer: creator.publicKey,
    table,
    seat0: seatAccounts[0],
    seat1: seatAccounts[1],
    seat2: seatAccounts[2],
    seat3: seatAccounts[3],
  })
  .rpc();

// wait for the base layer copy
for (let i = 0; i < 30; i++) {
  await new Promise((r) => setTimeout(r, 1000));
  const info = await connection.getAccountInfo(table);
  if (info) break;
}

const winnerAccount = authorities[winner];
const before = await connection.getBalance(winnerAccount);
const baseProgram = makeProgram(connection, wallet);
const settleSig = await baseProgram.methods
  .settle()
  .accounts({ payer: wallet.publicKey, table, winnerAccount, pool: (await import("./lib/client")).poolPda() })
  .rpc();
const after = await connection.getBalance(winnerAccount);

const out = {
  table: table.toBase58(),
  tableId: id.toString(),
  ringSig,
  undelegateSig,
  settleSig,
  winner,
  isHuman: settled.isHuman[winner] === 1,
  before: before / LAMPORTS_PER_SOL,
  after: after / LAMPORTS_PER_SOL,
  delta: (after - before) / LAMPORTS_PER_SOL,
};
fs.writeFileSync("docs/spike-settle.json", JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
