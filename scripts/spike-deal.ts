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
console.log("table", table.toBase58(), "id", id.toString());

const delegated = await delegateAll(connection, creator, id, [table, ...seatAccounts]);
console.log("delegated", delegated.length);

const { connection: creatorTee } = await teeConnection(TEE_ENDPOINT, creator);
const teeProgram = makeProgram(creatorTee, creator);
const permissions = await initPermissions(teeProgram, id, table, seatAccounts, authorities, creator);
console.log("permissions", permissions.length);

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

// wait for the callback
let state = 0;
for (let i = 0; i < 30; i++) {
  await new Promise((r) => setTimeout(r, 500));
  const t = await teeProgram.account.table.fetch(table);
  state = t.state;
  if (state === 2) break;
}
console.log("table state", state);

// read each seat as its own authority
const summary: any[] = [];
const seatPdaList = seatPdas(id);
for (let i = 0; i < 4; i++) {
  const { connection: seatTee } = await teeConnection(TEE_ENDPOINT, seats[i]);
  const info = await seatTee.getAccountInfo(seatPdaList[i]);
  const seat = teeProgram.coder.accounts.decode("seat", info!.data);
  summary.push({
    seat: i,
    corner: seat.corner,
    lots: seat.lots.map((l: any) => ({
      asset: l.asset,
      units: l.units.toString(),
      trueUnits: l.trueUnits.toString(),
      dud: l.trueUnits.toString() !== l.units.toString(),
    })),
  });
}
for (const s of summary) {
  const duds = s.lots.filter((l: any) => l.dud).length;
  console.log(
    `seat ${s.seat} corner=${s.corner} duds=${duds} assets=${s.lots.map((l: any) => l.asset).join(",")}`,
  );
}

const result = {
  table: table.toBase58(),
  tableId: id.toString(),
  dealSig,
  delegated,
  permissions,
  state,
  oracleQueue: ORACLE_QUEUE,
  seats: summary,
};
fs.writeFileSync("docs/spike-deal.json", JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
