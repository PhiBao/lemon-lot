"use client";

import { BN } from "@coral-xyz/anchor";
import { permissionPdaFromAccount } from "@magicblock-labs/ephemeral-rollups-sdk";
import {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  Transaction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import {
  BASE_ENDPOINT,
  EPHEMERAL_VAULT,
  ER_VALIDATOR,
  MAGIC_PROGRAM,
  ORACLE_QUEUE,
  PERMISSION_PROGRAM,
  POT_SOL,
  PRICE_FEEDS,
  PROGRAM_ID,
  ROUND_SECS,
} from "./config";
import { getBurner } from "./burner";
import { teeConnection } from "./er";
import {
  fetchSeat,
  fetchTable,
  makeProgram,
  playerPda,
  poolPda,
  seatPda,
  tablePda,
} from "./program";
import type { Seat, Table } from "./program";

export type StepKey =
  | "fund"
  | "table"
  | "delegate"
  | "private"
  | "deal"
  | "bell"
  | "undelegate"
  | "settle";

export type Step = {
  key: StepKey;
  label: string;
  status: "wait" | "run" | "done" | "fail";
  sig?: string;
  note?: string;
};

export type Round = {
  id: BN;
  table: PublicKey;
  seats: PublicKey[];
  authorities: PublicKey[];
  bots: Keypair[];
  burner: Keypair;
  teeToken: string;
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Devnet RPCs drop blockhashes; retry a transaction a few times. */
async function withRetry<T>(fn: () => Promise<T>, attempts = 3): Promise<T> {
  let last: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (e) {
      last = e;
      const msg = String((e as Error)?.message ?? e);
      if (/already in use|already been processed|0x0/i.test(msg)) throw e;
      await sleep(1200 + i * 800);
    }
  }
  throw last;
}

async function waitFor<T>(
  fn: () => Promise<T | null>,
  timeoutMs: number,
  intervalMs = 500,
): Promise<T> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const value = await fn();
    if (value !== null) return value;
    await sleep(intervalMs);
  }
  throw new Error("timed out waiting for the chain");
}

export async function baseConnection(): Promise<Connection> {
  return new Connection(BASE_ENDPOINT, "confirmed");
}

/** Ask the house faucet for a little devnet SOL if the burner is empty. */
export async function ensureFunded(
  burner: Keypair,
  connection: Connection,
): Promise<string | null> {
  const balance = await connection.getBalance(burner.publicKey);
  if (balance >= 0.03 * LAMPORTS_PER_SOL) return null;
  const res = await fetch("/api/faucet", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ pubkey: burner.publicKey.toBase58() }),
  });
  const json = (await res.json()) as { ok?: boolean; sig?: string; error?: string };
  if (!res.ok || !json.ok) {
    throw new Error(json.error || "the faucet is dry — try again in a minute");
  }
  return json.sig ?? null;
}

/** Start a round: table, delegation, private seats, VRF deal. */
export async function startRound(
  onStep: (step: Step) => void,
  botCount = 3,
): Promise<Round> {
  const burner = getBurner();
  const connection = await baseConnection();
  const step = (key: StepKey, label: string, status: Step["status"], extra?: Partial<Step>) =>
    onStep({ key, label, status, ...extra });

  step("fund", "FUND", "run");
  await ensureFunded(burner, connection);
  step("fund", "FUND", "done");

  const bots = Array.from({ length: botCount }, () => Keypair.generate());
  const authorities = [burner.publicKey, ...bots.map((b) => b.publicKey)];
  const isHuman = [1, ...bots.map(() => 0)];
  const id = new BN(Date.now());
  const table = tablePda(id);
  const seats = [0, 1, 2, 3].map((i) => seatPda(id, i));
  const program = makeProgram(connection, burner);

  step("table", "TABLE", "run");
  const tableSig = await program.methods
    .createTable(id, authorities, isHuman)
    .signers([burner])
    .accounts({
      creator: burner.publicKey,
      pool: poolPda(),
      player: playerPda(burner.publicKey),
      table,
      seat0: seats[0],
      seat1: seats[1],
      seat2: seats[2],
      seat3: seats[3],
      systemProgram: SystemProgram.programId,
    })
    .rpc();
  step("table", "TABLE", "done", { sig: tableSig });

  step("delegate", "PRIVATE SEATS", "run");
  const delegateSigs: string[] = [];
  for (let type = 0; type < 5; type++) {
    const pda = type === 0 ? table : seats[type - 1];
    delegateSigs.push(
      await withRetry(() =>
        program.methods
          .delegateAccount(id, type)
          .accounts({ pda, payer: burner.publicKey, validator: ER_VALIDATOR })
          .rpc(),
      ),
    );
  }

  const { connection: tee, token } = await teeConnection(burner);
  const teeProgram = makeProgram(tee, burner);
  for (let type = 0; type < 5; type++) {
    const pda = type === 0 ? table : seats[type - 1];
    const members =
      type === 0 ? null : [{ flags: 1 | 2, pubkey: authorities[type - 1] }];
    await withRetry(() =>
      teeProgram.methods
        .initPermission(id, type, members)
        .accounts({
          permissionedAccount: pda,
          permission: permissionPdaFromAccount(pda),
          authority: burner.publicKey,
          permissionProgram: PERMISSION_PROGRAM,
          ephemeralVault: EPHEMERAL_VAULT,
          magicProgram: MAGIC_PROGRAM,
        })
        .rpc(),
    );
  }
  step("delegate", "PRIVATE SEATS", "done", { sig: delegateSigs[0] });

  step("deal", "DEAL", "run");
  const seed = Array.from(crypto.getRandomValues(new Uint8Array(32)));
  const dealSig = await withRetry(() => teeProgram.methods
    .deal(id, seed)
    .accounts({
      payer: burner.publicKey,
      table,
      seat0: seats[0],
      seat1: seats[1],
      seat2: seats[2],
      seat3: seats[3],
      price0: PRICE_FEEDS[0],
      price1: PRICE_FEEDS[1],
      price2: PRICE_FEEDS[2],
      price3: PRICE_FEEDS[3],
      oracleQueue: ORACLE_QUEUE,
    })
    .rpc());
  step("deal", "DEAL", "done", { sig: dealSig });

  // fund the bots a hair so they can pay their own (zero) ER fees
  for (const bot of bots) {
    try {
      const tx = new Transaction().add(
        SystemProgram.transfer({
          fromPubkey: burner.publicKey,
          toPubkey: bot.publicKey,
          lamports: 2_000_000,
        }),
      );
      await sendAndConfirmTransaction(connection, tx, [burner], {
        commitment: "confirmed",
      });
    } catch {
      // a bot without lamports can still be signed for; ignore
    }
  }

  await waitFor(async () => {
    const t = await fetchTable(teeProgram, table);
    return t.state === 2 ? t : null;
  }, 20_000);

  return { id, table, seats, authorities, bots, burner, teeToken: token };
}

export async function tableFor(round: Round): Promise<Table> {
  const { connection: tee } = await teeConnection(round.burner);
  const program = makeProgram(tee, round.burner);
  return fetchTable(program, round.table);
}

export async function ownSeat(round: Round): Promise<Seat> {
  const { connection: tee } = await teeConnection(round.burner);
  const program = makeProgram(tee, round.burner);
  return fetchSeat(program, round.seats[0]);
}

/** Ring the bell, bring the state back, pay the winner. */
export async function finishRound(
  round: Round,
  onStep: (step: Step) => void,
): Promise<{ winner: number; sigs: Record<string, string> }> {
  const step = (key: StepKey, label: string, status: Step["status"], extra?: Partial<Step>) =>
    onStep({ key, label, status, ...extra });
  const sigs: Record<string, string> = {};
  const { connection: tee, token } = await teeConnection(round.burner);
  const teeProgram = makeProgram(tee, round.burner);

  step("bell", "BELL", "run");
  const table = await fetchTable(teeProgram, round.table);
  const deadlineMs = table.deadline.toNumber() * 1000;
  if (Date.now() < deadlineMs) await sleep(deadlineMs - Date.now() + 800);

  const permissions = round.seats.map((s) => permissionPdaFromAccount(s));
  const ringAccounts = {
      payer: round.burner.publicKey,
      table: round.table,
      seat0: round.seats[0],
      seat1: round.seats[1],
      seat2: round.seats[2],
      seat3: round.seats[3],
      price0: PRICE_FEEDS[0],
      price1: PRICE_FEEDS[1],
      price2: PRICE_FEEDS[2],
      price3: PRICE_FEEDS[3],
      permission0: permissions[0],
      permission1: permissions[1],
      permission2: permissions[2],
      permission3: permissions[3],
      permissionProgram: PERMISSION_PROGRAM,
      ephemeralVault: EPHEMERAL_VAULT,
      magicProgram: MAGIC_PROGRAM,
    };
  // The TEE clock can lag wall time by a second or two: retry until it agrees.
  for (let attempt = 0; attempt < 25; attempt++) {
    try {
      sigs.bell = await teeProgram.methods.ringBell().accounts(ringAccounts).rpc();
      break;
    } catch (e) {
      const anyE = e as { message?: string; logs?: string[]; error?: { errorMessage?: string } };
      const msg = `${anyE?.message ?? ""} ${anyE?.error?.errorMessage ?? ""} ${(anyE?.logs ?? []).join(" ")} ${String(e)}`;
      if (/not live|not settled|already/i.test(msg)) throw e;
      // anything else at the bell is almost always clock skew; retry
      await sleep(1000);
    }
  }
  if (!sigs.bell) throw new Error("the bell would not ring");
  step("bell", "BELL", "done", { sig: sigs.bell });

  step("undelegate", "REVEAL", "run");
  sigs.undelegate = await teeProgram.methods
    .undelegateTable(round.id)
    .accounts({
      payer: round.burner.publicKey,
      table: round.table,
      seat0: round.seats[0],
      seat1: round.seats[1],
      seat2: round.seats[2],
      seat3: round.seats[3],
    })
    .rpc();
  step("undelegate", "REVEAL", "done", { sig: sigs.undelegate });

  const connection = await baseConnection();
  const program = makeProgram(connection, round.burner);
  const DELEGATION_PROGRAM = "DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh";
  const settled = await waitFor(async () => {
    const info = await connection.getAccountInfo(round.table);
    if (!info) return null;
    if (info.owner.toBase58() === DELEGATION_PROGRAM) return null;
    const t = await fetchTable(program, round.table);
    return t.state === 3 ? t : null;
  }, 40_000, 1000);

  step("settle", "PAY", "run");
  const winner = settled.winner;
  sigs.settle = await program.methods
    .settle()
    .accounts({
      payer: round.burner.publicKey,
      table: round.table,
      winnerAccount: settled.seats[winner],
      pool: poolPda(),
    })
    .rpc();
  step("settle", "PAY", "done", { sig: sigs.settle });

  return { winner, sigs };
}

export async function potSol(): Promise<number> {
  return POT_SOL;
}

export async function roundSeconds(): Promise<number> {
  return ROUND_SECS;
}

export { PROGRAM_ID };
