import { Connection, Keypair } from "@solana/web3.js";
import { permissionPdaFromAccount } from "@magicblock-labs/ephemeral-rollups-sdk";
import fs from "node:fs";
import {
  fundFrom,
  ER_VALIDATOR,
  EPHEMERAL_VAULT,
  MAGIC_PROGRAM,
  PERMISSION_PROGRAM,
  RPC,
  TEE_ENDPOINT,
  loadWallet,
  makeProgram,
  poolPda,
  playerPda,
  tablePda,
  seatPdas,
  randomId,
  SYSTEM,
} from "./lib/client";
import { teeConnection } from "./lib/auth";

// AUTHORITY_FLAG | TX_LOGS_FLAG (see ephemeral_rollups_sdk access-control)
const MEMBER_FLAGS = 1 | 2;

const wallet = loadWallet();
const connection = new Connection(RPC, "confirmed");
const program = makeProgram(connection, wallet);

// A fresh creator avoids the per-authority cooldown between spike runs.
const creator = Keypair.generate();
await fundFrom(connection, wallet, creator.publicKey, 0.05);

const seats = [0, 1, 2, 3].map(() => Keypair.generate());
const authorities = seats.map((s) => s.publicKey);

// 1. create the table
const id = randomId();
const table = tablePda(id);
const seatAccounts = seatPdas(id);
const createSig = await program.methods
  .createTable(id, authorities, [1, 0, 0, 0])
  .signers([creator])
  .accounts({
    creator: creator.publicKey,
    pool: poolPda(),
    player: playerPda(creator.publicKey),
    table,
    seat0: seatAccounts[0],
    seat1: seatAccounts[1],
    seat2: seatAccounts[2],
    seat3: seatAccounts[3],
    systemProgram: SYSTEM,
  })
  .rpc();
console.log("1. table created:", table.toBase58(), createSig);

// 2. delegate table + seats to the TEE rollup
const delegated: string[] = [];
const accounts = [table, ...seatAccounts];
for (let type = 0; type < 5; type++) {
  const sig = await program.methods
    .delegateAccount(id, type)
    .accounts({
      pda: accounts[type],
      payer: wallet.publicKey,
      validator: ER_VALIDATOR,
    })
    .rpc();
  delegated.push(sig);
}
console.log("2. delegated 5 accounts");

// 3. permissions: table public, each seat private to its authority.
// Permissions are created on the ER (the permission program only lives there),
// so this runs over the authenticated TEE connection.
const { connection: tee, token } = await teeConnection(TEE_ENDPOINT, wallet);
const teeProgram = makeProgram(tee, wallet);
const permissions: string[] = [];
for (let type = 0; type < 5; type++) {
  const addr = accounts[type];
  const members =
    type === 0 ? null : [{ flags: MEMBER_FLAGS, pubkey: authorities[type - 1] }];
  const sig = await teeProgram.methods
    .initPermission(id, type, members)
    .accounts({
      permissionedAccount: addr,
      permission: permissionPdaFromAccount(addr),
      authority: wallet.publicKey,
      permissionProgram: PERMISSION_PROGRAM,
      ephemeralVault: EPHEMERAL_VAULT,
      magicProgram: MAGIC_PROGRAM,
    })
    .rpc();
  permissions.push(sig);
}
console.log("3. permissions created");

// 4. privacy proof: seat 0's authority reads its own seat, then seat 1
const { connection: seatTee } = await teeConnection(TEE_ENDPOINT, seats[0]);
const own = await seatTee.getAccountInfo(seatAccounts[0]);
let other: unknown = null;
let otherError: string | null = null;
try {
  other = await seatTee.getAccountInfo(seatAccounts[1]);
} catch (e) {
  otherError = String((e as Error).message ?? e);
}

const result = {
  program: program.programId.toBase58(),
  table: table.toBase58(),
  tableId: id.toString(),
  teeEndpoint: TEE_ENDPOINT,
  tokenExpiresAt: Date.now(),
  createSig,
  delegated,
  permissions,
  ownSeat: own
    ? {
        owner: own.owner.toBase58(),
        dataLen: own.data.length,
        lamports: own.lamports,
      }
    : "NOT FOUND",
  otherSeat: other ? "READABLE (FAIL)" : `DENIED (${otherError ?? "empty"})`,
};
fs.mkdirSync("docs", { recursive: true });
fs.writeFileSync("docs/spike-privacy.txt", JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
