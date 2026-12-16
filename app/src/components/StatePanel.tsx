"use client";

export type Phase = "idle" | "boot" | "lobby" | "live" | "closing" | "settled" | "error";

export const STATE_PANELS: Record<string, { title: string; copy: string }> = {
  error: { title: "THE YARD IS CLOSED", copy: "Something broke. Retry." },
  faucet: { title: "THE FAUCET IS DRY", copy: "No devnet SOL for your burner." },
  abandoned: { title: "THIS LOT WAS LEFT", copy: "Someone walked away mid-round." },
};
