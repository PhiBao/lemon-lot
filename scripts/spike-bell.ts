import { Connection, Keypair } from "@solana/web3.js";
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
import { permissionPdaFromAccount } from "@magicblock-labs/ephemeral-rollups-sdk";
import { EPHEMERAL_VAULT, MAGIC_PROGRAM, PERMISSION_PROGRAM } from "./lib/client";

const ORACLE_QUEUE = "5hBR571xnXppuCPveTrctfTU7tJLSN94nq7kv7FRK5Tc";

const wallet = loadWallet();
const connection = new Connection(RPC, "confirmed");

const creator = Keypair.generate();
await fundFrom(connection, wallet, creator.publicKey, 0.06);

const seats = [0, 1, 2, 3].map(() => Keypair.generate());
const authorities = seats.map((s) => s.publicKey);
const id = randomId();

const { table, seats: seatAccounts } = await createTable(
  connection,
  creator,
  id,
  authorities,
  [1, 0, 0, 0],
);
const delegated = await delegateAll(connection, creator, id, [table, ...seatAccounts]);
const { connection: creatorTee } = await teeConnection(TEE_ENDPOINT, creator);
const teeProgram = makeProgram(creatorTee, creator);
const permissions = await initPermissions(
  teeProgram,
  id,
  table,
  seatAccounts,
  authorities,
  creator,
);
console.log("setup done", delegated.length, permissions.length);

const clientSeed = [...randomBytes(32)];
const dealSig = await teeProgram.methods
  .deal(id, clientSeed)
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
console.log("deal requested", dealSig);

let deadline = 0;
for (let i = 0; i < 40; i++) {
  await new Promise((r) => setTimeout(r, 500));
  const t = await teeProgram.account.table.fetch(table);
  if (t.state === 2) {
    deadline = Number(t.deadline);
    break;
  }
}
const waitMs = Math.max(0, deadline * 1000 - Date.now()) + 1500;
console.log("waiting", Math.round(waitMs / 1000), "s for the deadline");
await new Promise((r) => setTimeout(r, waitMs));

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
    permission0: permissionPdaFromAccount(seatAccounts[0]),
    permission1: permissionPdaFromAccount(seatAccounts[1]),
    permission2: permissionPdaFromAccount(seatAccounts[2]),
    permission3: permissionPdaFromAccount(seatAccounts[3]),
    permissionProgram: PERMISSION_PROGRAM,
    ephemeralVault: EPHEMERAL_VAULT,
    magicProgram: MAGIC_PROGRAM,
  })
  .rpc();
console.log("bell rung", ringSig);

const t = await teeProgram.account.table.fetch(table);
const out = {
  table: table.toBase58(),
  tableId: id.toString(),
  dealSig,
  ringSig,
  state: t.state,
  winner: t.winner,
  scores: t.scores.map((s: any) => s.toString()),
  prices: t.prices.map((p: any) => ({ price: p.price.toString(), exp: p.exp })),
};
fs.writeFileSync("docs/spike-bell.json", JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
