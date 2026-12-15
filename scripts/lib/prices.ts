import { PublicKey } from "@solana/web3.js";

export const ORACLE_PROGRAM = new PublicKey(
  "PriCems5tHihc6UDXDjzjeawomAwBduWMGAi8ZUjppd",
);

/** SOL, BONK, WIF, JUP feed accounts on the MagicBlock ER. */
export const PRICES = [
  new PublicKey("ENYwebBThHzmzwPLAQvCucUTsjyfBSZdD9ViXksS4jPu"),
  new PublicKey("4WWpu2fva3uZjmZS95fezYFfoydmYi3PU7ApnqG9cYss"),
  new PublicKey("Cy6KSY9DCcJ5HiKL3H4ir6XiSC1PczCCJj7LEe9Y8A7x"),
  new PublicKey("G2kZYbT2e2qig54RH8FY6G5ihq1QsxTZsNVuAZMV7AW2"),
];

export const ASSETS = [
  { name: "SOL", decimals: 9, exponent: -8, faceUnits: 6_500_000n },
  { name: "BONK", decimals: 5, exponent: -10, faceUnits: 4_000_000_000n },
  { name: "WIF", decimals: 6, exponent: -8, faceUnits: 900_000n },
  { name: "JUP", decimals: 6, exponent: -8, faceUnits: 1_200_000n },
];
