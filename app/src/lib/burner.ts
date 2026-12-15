"use client";

import { Keypair } from "@solana/web3.js";
import bs58 from "bs58";
import { BURNER_STORAGE_KEY } from "./config";

/** The player's account: a keypair in localStorage, no wallet extension. */
export function getBurner(): Keypair {
  if (typeof window === "undefined") throw new Error("burner is browser-only");
  const stored = window.localStorage.getItem(BURNER_STORAGE_KEY);
  if (stored) {
    try {
      return Keypair.fromSecretKey(bs58.decode(stored));
    } catch {
      window.localStorage.removeItem(BURNER_STORAGE_KEY);
    }
  }
  const keypair = Keypair.generate();
  window.localStorage.setItem(BURNER_STORAGE_KEY, bs58.encode(keypair.secretKey));
  return keypair;
}

export function resetBurner(): Keypair {
  if (typeof window !== "undefined") {
    window.localStorage.removeItem(BURNER_STORAGE_KEY);
  }
  return getBurner();
}

export function hasBurner(): boolean {
  return (
    typeof window !== "undefined" &&
    !!window.localStorage.getItem(BURNER_STORAGE_KEY)
  );
}
