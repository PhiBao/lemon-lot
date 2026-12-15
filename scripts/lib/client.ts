import anchorPkg from "@coral-xyz/anchor";
import BN from "bn.js";
import {
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import bs58 from "bs58";

const { AnchorProvider, Program, Wallet } = anchorPkg as any;

const here = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(here, "../..");
dotenv.config({ path: path.join(ROOT, ".env") });

export { BN };

export const RPC = process.env.RPC_URL || "https://api.devnet.solana.com";
export const TEE_ENDPOINT =
  process.env.TEE_ENDPOINT || "https://devnet-tee.magicblock.app";
export const ER_VALIDATOR = new PublicKey(
  process.env.ER_VALIDATOR || "MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo",
);
export const PERMISSION_PROGRAM = new PublicKey(
  "ACLseoPoyC3cBqoUtkbjZ4aDrkurZW86v19pXz2XQnp1",
);
export const MAGIC_PROGRAM = new PublicKey(
  "Magic11111111111111111111111111111111111111",
);
export const EPHEMERAL_VAULT = new PublicKey(
  "MagicVau1t999999999999999999999999999999999",
);

export function loadWallet(): Keypair {
  const raw = process.env.PRIVATE_KEY;
  if (!raw) throw new Error("PRIVATE_KEY missing in .env");
  const secret = raw.trim().startsWith("[")
    ? Uint8Array.from(JSON.parse(raw))
    : bs58.decode(raw.trim());
  return Keypair.fromSecretKey(secret);
}

export function loadIdl(): any {
  const p = path.join(ROOT, "target/idl/lemon_lot.json");
  return JSON.parse(fs.readFileSync(p, "utf8"));
}

export const PROGRAM_ID = new PublicKey(loadIdl().address);

export function makeProgram(connection: Connection, wallet: Keypair) {
  const provider = new AnchorProvider(
    connection,
    new Wallet(wallet),
    { commitment: "confirmed" },
  );
  return new Program(loadIdl(), provider);
}

export const poolPda = () =>
  PublicKey.findProgramAddressSync([Buffer.from("pool")], PROGRAM_ID)[0];

export const playerPda = (authority: PublicKey) =>
  PublicKey.findProgramAddressSync(
    [Buffer.from("player"), authority.toBuffer()],
    PROGRAM_ID,
  )[0];

export const tablePda = (id: BN) =>
  PublicKey.findProgramAddressSync(
    [Buffer.from("table"), id.toArrayLike(Buffer, "le", 8)],
    PROGRAM_ID,
  )[0];

export const seatPda = (id: BN, index: number) =>
  PublicKey.findProgramAddressSync(
    [Buffer.from("seat"), id.toArrayLike(Buffer, "le", 8), Buffer.from([index])],
    PROGRAM_ID,
  )[0];

export const seatPdas = (id: BN) =>
  [0, 1, 2, 3].map((i) => seatPda(id, i));

export async function airdrop(
  connection: Connection,
  to: PublicKey,
  sol: number,
): Promise<void> {
  const sig = await connection.requestAirdrop(to, sol * 1e9);
  const latest = await connection.getLatestBlockhash();
  await connection.confirmTransaction({ signature: sig, ...latest }, "confirmed");
}

export async function fundFrom(
  connection: Connection,
  from: Keypair,
  to: PublicKey,
  sol: number,
): Promise<string> {
  const tx = new Transaction().add(
    SystemProgram.transfer({
      fromPubkey: from.publicKey,
      toPubkey: to,
      lamports: Math.round(sol * 1e9),
    }),
  );
  return sendAndConfirmTransaction(connection, tx, [from], { commitment: "confirmed" });
}

export function randomId(): BN {
  return new BN(Date.now());
}

export const SYSTEM = SystemProgram.programId;
