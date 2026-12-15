import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction, sendAndConfirmTransaction } from "@solana/web3.js";
import bs58 from "bs58";
import { BASE_ENDPOINT, POT_SOL } from "@/lib/config";

/**
 * Devnet SOL for a burner. The public cluster faucet is closed, so the house
 * pays. The faucet key holds no program authority and never the pot.
 */
const MAX_PER_IP_PER_HOUR = 6;

const hits = new Map<string, number[]>();

function rateLimited(ip: string): boolean {
  const now = Date.now();
  const window = (hits.get(ip) ?? []).filter((t) => now - t < 60 * 60 * 1000);
  window.push(now);
  hits.set(ip, window);
  return window.length > MAX_PER_IP_PER_HOUR;
}

export async function POST(request: Request) {
  const secret = process.env.FAUCET_SECRET;
  if (!secret) {
    return Response.json(
      { ok: false, error: "no faucet configured" },
      { status: 501 },
    );
  }
  const amount = Number(process.env.FAUCET_AMOUNT_LAMPORTS || POT_SOL * LAMPORTS_PER_SOL);

  let pubkey: string;
  try {
    const body = (await request.json()) as { pubkey?: string };
    pubkey = body.pubkey ?? "";
  } catch {
    return Response.json({ ok: false, error: "bad request" }, { status: 400 });
  }

  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (rateLimited(ip)) {
    return Response.json(
      { ok: false, error: "the faucet is dry for you — try again later" },
      { status: 429 },
    );
  }

  let recipient: PublicKey;
  try {
    recipient = new PublicKey(pubkey);
  } catch {
    return Response.json({ ok: false, error: "bad pubkey" }, { status: 400 });
  }

  try {
    const keypair = Keypair.fromSecretKey(bs58.decode(secret));
    const connection = new Connection(BASE_ENDPOINT, "confirmed");
    const balance = await connection.getBalance(recipient);
    if (balance >= 0.01 * LAMPORTS_PER_SOL) {
      return Response.json({ ok: true, skipped: true, balance });
    }
    const tx = new Transaction().add(
      SystemProgram.transfer({
        fromPubkey: keypair.publicKey,
        toPubkey: recipient,
        lamports: Math.round(amount),
      }),
    );
    const sig = await sendAndConfirmTransaction(connection, tx, [keypair], {
      commitment: "confirmed",
    });
    return Response.json({ ok: true, sig });
  } catch (e) {
    return Response.json(
      { ok: false, error: (e as Error).message.slice(0, 140) },
      { status: 502 },
    );
  }
}
