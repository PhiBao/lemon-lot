import { Connection } from "@solana/web3.js";
import { BN, RPC, loadWallet, makeProgram, poolPda } from "./lib/client";
import { SYSTEM } from "./lib/client";

/** Raise the table cap and top the pot pool up from the dev wallet. */
const wallet = loadWallet();
const connection = new Connection(RPC, "confirmed");
const program = makeProgram(connection, wallet);
const pool = poolPda();

const sig = await program.methods
  .setMaxTables(500)
  .accounts({ authority: wallet.publicKey, pool })
  .rpc();
console.log("set_max_tables(500):", sig);

await program.methods
  .fundPool(new BN(1_500_000_000))
  .accounts({ funder: wallet.publicKey, pool, systemProgram: SYSTEM })
  .rpc();

const bal = await connection.getBalance(pool);
const info: any = await program.account.pool.fetch(pool);
console.log(
  "pool now:",
  bal / 1e9,
  "SOL | max_tables:",
  info.maxTables,
  "| tables_created:",
  info.tablesCreated,
);
