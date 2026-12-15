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
for (let i = 0; i < 30; i++) {
  await new Promise((r) => setTimeout(r, 500));
  const t = await teeProgram.account.table.fetch(table);
  if (t.state === 2) break;
}

// seat 0's authority makes an offer to seat 1; seat 1 accepts
const { connection: s0 } = await teeConnection(TEE_ENDPOINT, seats[0]);
const p0 = makeProgram(s0, seats[0]);
const { connection: s1 } = await teeConnection(TEE_ENDPOINT, seats[1]);
const p1 = makeProgram(s1, seats[1]);

const before0 = p0.coder.accounts.decode("seat", (await s0.getAccountInfo(seatAccounts[0]))!.data);
const before1 = p1.coder.accounts.decode("seat", (await s1.getAccountInfo(seatAccounts[1]))!.data);

const makeSig = await p0.methods
  .makeOffer(id, 0, 1, 0, 0)
  .accounts({ payer: seats[0].publicKey, table, fromSeat: seatAccounts[0] })
  .rpc();
const acceptSig = await p1.methods
  .acceptOffer(id, 0)
  .accounts({
    payer: seats[1].publicKey,
    table,
    seat0: seatAccounts[0],
    seat1: seatAccounts[1],
    seat2: seatAccounts[2],
    seat3: seatAccounts[3],
  })
  .rpc();

const after0 = p0.coder.accounts.decode("seat", (await s0.getAccountInfo(seatAccounts[0]))!.data);
const after1 = p1.coder.accounts.decode("seat", (await s1.getAccountInfo(seatAccounts[1]))!.data);

const out = {
  table: table.toBase58(),
  tableId: id.toString(),
  makeSig,
  acceptSig,
  before: {
    seat0: { asset: before0.lots[0].asset, units: before0.lots[0].units.toString() },
    seat1: { asset: before1.lots[0].asset, units: before1.lots[0].units.toString() },
  },
  after: {
    seat0: { asset: after0.lots[0].asset, units: after0.lots[0].units.toString() },
    seat1: { asset: after1.lots[0].asset, units: after1.lots[0].units.toString() },
  },
  swapped:
    before0.lots[0].asset === after1.lots[0].asset &&
    before1.lots[0].asset === after0.lots[0].asset,
};
fs.writeFileSync("docs/spike-offers.json", JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
