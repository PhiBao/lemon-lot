import { Connection, Keypair, SystemProgram, Transaction, sendAndConfirmTransaction, LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import { loadWallet, RPC } from "./lib/client";
const connection = new Connection(RPC, "confirmed");
const from = loadWallet();
const to = new PublicKey("6UPFiKL4NPPBC98e7aMX3aCft8U7WfqHL1p6wMgnbiuC");
const tx = new Transaction().add(SystemProgram.transfer({ fromPubkey: from.publicKey, toPubkey: to, lamports: Math.round(0.8 * LAMPORTS_PER_SOL) }));
const sig = await sendAndConfirmTransaction(connection, tx, [from]);
console.log("transferred", sig);
