"use client";

import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import bs58 from "bs58";
import nacl from "tweetnacl";
import { AUTH_STORAGE_PREFIX, TEE_ENDPOINT, TEE_WS_ENDPOINT } from "./config";

type Auth = { token: string; expiresAt: number };

async function fetchToken(keypair: Keypair): Promise<Auth> {
  const params = new URLSearchParams({ pubkey: keypair.publicKey.toBase58() });
  const challengeRes = await fetch(`${TEE_ENDPOINT}/auth/challenge?${params}`);
  const challengeJson = (await challengeRes.json()) as {
    challenge?: string;
    error?: string;
  };
  if (!challengeJson.challenge) {
    throw new Error(challengeJson.error || "no challenge from the rollup");
  }
  const signature = nacl.sign.detached(
    new Uint8Array(Buffer.from(challengeJson.challenge, "utf-8")),
    keypair.secretKey,
  );
  const loginRes = await fetch(`${TEE_ENDPOINT}/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      pubkey: keypair.publicKey.toBase58(),
      challenge: challengeJson.challenge,
      signature: bs58.encode(signature),
    }),
  });
  const loginJson = (await loginRes.json()) as Auth & { error?: string };
  if (!loginRes.ok || !loginJson.token) {
    throw new Error(loginJson.error || "login rejected by the rollup");
  }
  return {
    token: loginJson.token,
    expiresAt: loginJson.expiresAt ?? Date.now() + 1000 * 60 * 60,
  };
}

const memory = new Map<string, Auth>();

/** Authenticated TEE connection for one identity. Tokens are cached per key. */
export async function teeConnection(
  keypair: Keypair,
): Promise<{ connection: Connection; token: string }> {
  const cacheKey = `${AUTH_STORAGE_PREFIX}:${TEE_ENDPOINT}:${keypair.publicKey.toBase58()}`;
  let auth = memory.get(cacheKey);
  if (!auth && typeof window !== "undefined") {
    try {
      const raw = window.localStorage.getItem(cacheKey);
      if (raw) auth = JSON.parse(raw) as Auth;
    } catch {
      auth = undefined;
    }
  }
  const expMs = (a: Auth) => (a.expiresAt > 1e12 ? a.expiresAt : a.expiresAt * 1000);
  if (!auth || expMs(auth) - Date.now() < 60_000) {
    auth = await fetchToken(keypair);
    memory.set(cacheKey, auth);
    if (typeof window !== "undefined") {
      window.localStorage.setItem(cacheKey, JSON.stringify(auth));
    }
  }
  const base = TEE_ENDPOINT.replace(/\/$/, "");
  const ws = TEE_WS_ENDPOINT.replace(/\/$/, "");
  const url = `${base}?token=${auth.token}`;
  return {
    connection: new Connection(url, {
      wsEndpoint: `${ws}?token=${auth.token}`,
      commitment: "confirmed",
    }),
    token: auth.token,
  };
}

export function teeExplorerUrl(sig: string, token: string): string {
  const url = `${TEE_ENDPOINT.replace(/\/$/, "")}?token=${token}`;
  return `https://solscan.io/tx/${sig}?cluster=custom&customUrl=${encodeURIComponent(url)}`;
}

export function baseExplorerUrl(sig: string): string {
  return `https://explorer.solana.com/tx/${sig}?cluster=devnet`;
}

export function accountExplorerUrl(address: PublicKey): string {
  return `https://explorer.solana.com/address/${address.toBase58()}?cluster=devnet`;
}
