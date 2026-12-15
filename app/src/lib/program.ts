"use client";

import { AnchorProvider, Program, type Idl } from "@coral-xyz/anchor";
import { Connection, Keypair, PublicKey, type ConfirmOptions } from "@solana/web3.js";
import BN from "bn.js";
import idlJson from "./idl/lemon_lot.json";
import { ASSETS, LOTS, PROGRAM_ID, SEATS } from "./config";

export const IDL = idlJson as unknown as Idl;

export type ProgramClient = Program & { programId: PublicKey };

/** Anchor's Wallet is not exported from the ESM build, so sign directly. */
function walletOf(payer: Keypair) {
  return {
    publicKey: payer.publicKey,
    signTransaction: async (tx: { feePayer?: PublicKey; sign: (k: Keypair) => void }) => {
      tx.feePayer = payer.publicKey;
      tx.sign(payer);
      return tx;
    },
    signAllTransactions: async (txs: { feePayer?: PublicKey; sign: (k: Keypair) => void }[]) =>
      txs.map((tx) => {
        tx.feePayer = payer.publicKey;
        tx.sign(payer);
        return tx;
      }),
  };
}

export function makeProgram(connection: Connection, payer: Keypair): Program {
  const provider = new AnchorProvider(connection, walletOf(payer) as never, {
    commitment: "confirmed",
  } as ConfirmOptions);
  return new Program(IDL, provider);
}

export function tablePda(id: BN): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("table"), id.toArrayLike(Buffer, "le", 8)],
    PROGRAM_ID,
  )[0];
}

export function seatPda(id: BN, index: number): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("seat"), id.toArrayLike(Buffer, "le", 8), Buffer.from([index])],
    PROGRAM_ID,
  )[0];
}

export function poolPda(): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("pool")],
    PROGRAM_ID,
  )[0];
}

export function playerPda(authority: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("player"), authority.toBuffer()],
    PROGRAM_ID,
  )[0];
}

export type Offer = {
  active: number;
  to: number;
  give: number;
  want: number;
  expiry: BN;
};

export type Price = { price: BN; exp: number };

export type Table = {
  id: BN;
  creator: PublicKey;
  state: number;
  seats: PublicKey[];
  isHuman: number[];
  createdAt: BN;
  stateChangedAt: BN;
  deadline: BN;
  pot: BN;
  offers: Offer[];
  prices: Price[];
  scores: BN[];
  winner: number;
  faces: { asset: number; units: BN }[][];
  revealed: { asset: number; trueUnits: BN }[][];
};

export type Seat = {
  tableId: BN;
  index: number;
  authority: PublicKey;
  corner: number;
  lots: { asset: number; units: BN; trueUnits: BN }[];
};

export async function fetchTable(
  program: Program,
  address: PublicKey,
): Promise<Table> {
  return (await (program.account as any).table.fetch(address)) as Table;
}

export async function fetchSeat(
  program: Program,
  address: PublicKey,
): Promise<Seat> {
  return (await (program.account as any).seat.fetch(address)) as Seat;
}

export const isDud = (lot: { units: BN; trueUnits: BN }) =>
  !lot.trueUnits.eq(lot.units);

export function offerIsOpen(offer: Offer, nowSeconds: number): boolean {
  return offer.active === 1 && offer.expiry.gt(new BN(Math.max(0, nowSeconds)));
}

export const ASSET_NAMES = ["SOL", "BONK", "WIF", "JUP"];

export const faceValue = (lot: { asset: number; units: BN }, price: BN, exp: number) => {
  const decimals = ASSETS[lot.asset].decimals;
  const micro = lot.units.mul(price).div(new BN(10).pow(new BN(decimals - exp - 6)));
  return microToUsd(micro);
};

export function microToUsd(micro: BN): number {
  return micro.toNumber() / 1_000_000;
}

export function unitsToAmount(units: BN, assetIndex: number): string {
  const decimals = ASSETS[assetIndex].decimals;
  const value = Number(units.toString()) / 10 ** decimals;
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 10_000) return `${(value / 1_000).toFixed(1)}K`;
  if (value >= 100) return value.toFixed(0);
  if (value >= 1) return value.toFixed(3).replace(/0+$/, "").replace(/\.$/, "");
  if (value >= 0.001) return value.toFixed(4);
  return value.toFixed(6);
}

export const shortKey = (k: PublicKey) =>
  `${k.toBase58().slice(0, 4)}…${k.toBase58().slice(-4)}`;

export { LOTS, SEATS };
