import bs58 from "bs58";
import nacl from "tweetnacl";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";

export const SESSION_DURATION = 1000 * 60 * 60 * 24 * 30;

/**
 * TEE auth: ask for a challenge, sign it with the identity key, exchange it for
 * a token, then use `<endpoint>?token=<token>` as the RPC URL.
 * Mirrors @magicblock-labs/ephemeral-rollups-sdk/lib/access-control/auth.
 */
export async function getAuthToken(
  rpcUrl: string,
  publicKey: PublicKey,
  signMessage: (message: Uint8Array) => Promise<Uint8Array>,
): Promise<{ token: string; expiresAt: number }> {
  const params = new URLSearchParams({ pubkey: publicKey.toString() });
  const challengeResponse = await fetch(`${rpcUrl}/auth/challenge?${params}`);
  const { challenge, error } = (await challengeResponse.json()) as {
    challenge?: string;
    error?: string;
  };
  if (error) throw new Error(`challenge failed: ${error}`);
  if (!challenge) throw new Error("no challenge received");

  const signature = await signMessage(new Uint8Array(Buffer.from(challenge, "utf-8")));
  const authResponse = await fetch(`${rpcUrl}/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      pubkey: publicKey.toString(),
      challenge,
      signature: bs58.encode(signature),
    }),
  });
  const authJson = (await authResponse.json()) as {
    token?: string;
    expiresAt?: number;
    error?: string;
  };
  if (authResponse.status !== 200) {
    throw new Error(`login failed: ${authJson.error ?? authResponse.status}`);
  }
  if (!authJson.token) throw new Error("no token received");
  return {
    token: authJson.token,
    expiresAt: authJson.expiresAt ?? Date.now() + SESSION_DURATION,
  };
}

export async function teeConnection(
  endpoint: string,
  keypair: Keypair,
): Promise<{ connection: Connection; token: string }> {
  const { token } = await getAuthToken(endpoint, keypair.publicKey, async (m) =>
    nacl.sign.detached(m, keypair.secretKey),
  );
  const base = endpoint.replace(/\/$/, "");
  return { connection: new Connection(`${base}?token=${token}`, "confirmed"), token };
}
