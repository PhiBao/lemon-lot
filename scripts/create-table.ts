import { Connection, Keypair } from "@solana/web3.js";
import {
  BN,
  RPC,
  loadWallet,
  makeProgram,
  poolPda,
  playerPda,
  tablePda,
  seatPdas,
  randomId,
  SYSTEM,
} from "./lib/client";

const wallet = loadWallet();
const connection = new Connection(RPC, "confirmed");
const program = makeProgram(connection, wallet);

const id = randomId();
const seats = [
  Keypair.generate(),
  Keypair.generate(),
  Keypair.generate(),
  Keypair.generate(),
];
const authorities = seats.map((s) => s.publicKey);
const table = tablePda(id);
const seatAccounts = seatPdas(id);

const sig = await program.methods
  .createTable(id, authorities, [1, 0, 0, 0])
  .accounts({
    creator: wallet.publicKey,
    pool: poolPda(),
    player: playerPda(wallet.publicKey),
    table,
    seat0: seatAccounts[0],
    seat1: seatAccounts[1],
    seat2: seatAccounts[2],
    seat3: seatAccounts[3],
    systemProgram: SYSTEM,
  })
  .rpc();

const tableBal = await connection.getBalance(table);
console.log("table:", table.toBase58(), "sig:", sig);
console.log("id:", id.toString(), "pot:", tableBal / 1e9, "SOL");
console.log("seats:", authorities.map((a) => a.toBase58()).join(","));
