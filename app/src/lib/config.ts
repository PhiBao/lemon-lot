import { PublicKey } from "@solana/web3.js";
import idl from "./idl/lemon_lot.json";

export const PROGRAM_ID = new PublicKey(
  process.env.NEXT_PUBLIC_PROGRAM_ID || (idl as any).address,
);

export const BASE_ENDPOINT =
  process.env.NEXT_PUBLIC_BASE_ENDPOINT || "https://rpc.magicblock.app/devnet";
export const TEE_ENDPOINT =
  process.env.NEXT_PUBLIC_TEE_ENDPOINT || "https://devnet-tee.magicblock.app";
export const TEE_WS_ENDPOINT =
  process.env.NEXT_PUBLIC_TEE_WS_ENDPOINT || "wss://devnet-tee.magicblock.app";
export const ER_VALIDATOR = new PublicKey(
  process.env.NEXT_PUBLIC_ER_VALIDATOR || "MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo",
);

export const ORACLE_QUEUE = new PublicKey(
  "5hBR571xnXppuCPveTrctfTU7tJLSN94nq7kv7FRK5Tc",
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

export const PRICE_FEEDS = [
  new PublicKey("ENYwebBThHzmzwPLAQvCucUTsjyfBSZdD9ViXksS4jPu"),
  new PublicKey("4WWpu2fva3uZjmZS95fezYFfoydmYi3PU7ApnqG9cYss"),
  new PublicKey("Cy6KSY9DCcJ5HiKL3H4ir6XiSC1PczCCJj7LEe9Y8A7x"),
  new PublicKey("G2kZYbT2e2qig54RH8FY6G5ihq1QsxTZsNVuAZMV7AW2"),
];

export const ASSETS = [
  { name: "SOL", decimals: 9, exponent: -8 },
  { name: "BONK", decimals: 5, exponent: -10 },
  { name: "WIF", decimals: 6, exponent: -8 },
  { name: "JUP", decimals: 6, exponent: -8 },
];

export const SEATS = 4;
export const LOTS = 4;
export const ROUND_SECS = 60;
export const POT_SOL = 0.05;
export const EMPTY_AUTHORITY = "1111111111111111111111111111111111111111";
export const ROUND_STORAGE_KEY = "lemonlot-round";
export const BURNER_STORAGE_KEY = "lemonlot-burner";
export const AUTH_STORAGE_PREFIX = "lemonlot-auth";
export const MIN_PLAY_SOL = 0.01;
