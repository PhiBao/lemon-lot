import { Connection } from "@solana/web3.js";
import {
  BN,
  RPC,
  loadWallet,
  makeProgram,
  poolPda,
  SYSTEM,
} from "./lib/client";

const wallet = loadWallet();
const connection = new Connection(RPC, "confirmed");
const program = makeProgram(connection, wallet);
const pool = poolPda();

const info = await connection.getAccountInfo(pool);
if (!info) {
  const sig = await program.methods
    .initializePool(new BN(50_000_000), 60)
    .accounts({ authority: wallet.publicKey, pool, systemProgram: SYSTEM })
    .rpc();
  console.log("pool created", pool.toBase58(), sig);
}

await program.methods
  .fundPool(new BN(2_500_000_000))
  .accounts({ funder: wallet.publicKey, pool, systemProgram: SYSTEM })
  .rpc();

const bal = await connection.getBalance(pool);
console.log("pool:", pool.toBase58(), "balance:", bal / 1e9, "SOL");
