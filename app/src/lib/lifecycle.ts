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
import bs58 from "bs58";
import {
  BASE_ENDPOINT,
  EMPTY_AUTHORITY,
  EPHEMERAL_VAULT,
  ER_VALIDATOR,
  MAGIC_PROGRAM,
  ORACLE_QUEUE,
  PERMISSION_PROGRAM,
  POT_SOL,
  PRICE_FEEDS,
  PROGRAM_ID,
  ROUND_SECS,
  ROUND_STORAGE_KEY,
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

export type BotSeat = { index: number; keypair: Keypair };

export type Round = {
  id: BN;
  table: PublicKey;
  seats: PublicKey[];
  authorities: PublicKey[];
  bots: BotSeat[];
  burner: Keypair;
  teeToken: string;
  ownIndex: number;
  isCreator: boolean;
};

type PersistedRound = {
  id: string;
  ownIndex: number;
  isCreator: boolean;
  bots: { index: number; secret: string }[];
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
    try {
      const value = await fn();
      if (value !== null) return value;
    } catch {
      // keep polling
    }
    await sleep(intervalMs);
  }
  throw new Error("timed out waiting for the chain");
}

/** Turn a raw RPC/Anchor failure into yard copy. The raw text stays available. */
export function friendlyError(e: unknown): string {
  const anyE = e as { message?: string; logs?: string[]; error?: { errorMessage?: string } };
  const msg = `${anyE?.message ?? ""} ${anyE?.error?.errorMessage ?? ""} ${(anyE?.logs ?? []).join(" ")} ${String(e)}`;
  if (/insufficient lamports|insufficient funds/i.test(msg))
    return "NOT ENOUGH DEVNET SOL IN YOUR BURNER. TOP UP AND RETRY.";
  if (/Cooldown|cooldown/i.test(msg))
    return "ONE TABLE AT A TIME — WAIT A FEW SECONDS.";
  if (/PoolExhausted|pool is exhausted/i.test(msg))
    return "THE YARD IS OUT OF POTS. THE HOST HAS BEEN TOLD.";
  if (/PoolEmpty|pool has no funds/i.test(msg))
    return "THE POT POOL IS EMPTY. TRY AGAIN LATER.";
  if (/SeatTaken|seat is already taken/i.test(msg))
    return "THAT SEAT WAS JUST TAKEN. PICK ANOTHER TABLE.";
  if (/SeatsUnfilled|not every seat/i.test(msg))
    return "NOT EVERY SEAT IS FILLED YET.";
  if (/TooEarly|before the deadline/i.test(msg))
    return "THE BELL IS NOT READY YET.";
  if (/NotLive|table is not live/i.test(msg))
    return "THIS ROUND IS ALREADY OVER.";
  if (/timed out|was not confirmed/i.test(msg))
    return "THE CHAIN IS SLOW. RETRY THE STEP.";
  if (/User rejected|rejected/i.test(msg))
    return "CANCELLED. NOTHING WAS SENT.";
  return "THE YARD HIT A BUMP. DETAILS BELOW.";
}

export function rawError(e: unknown): string {
  const anyE = e as { message?: string; logs?: string[]; error?: { errorMessage?: string } };
  const parts = [anyE?.message, anyE?.error?.errorMessage, ...(anyE?.logs ?? []), String(e)];
  return parts.filter(Boolean).join("\n").slice(0, 1200);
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

// ---------------------------------------------------------------------------
// persistence (resume after refresh)

export function saveRound(round: Round): void {
  if (typeof window === "undefined") return;
  try {
    const data: PersistedRound = {
      id: round.id.toString(),
      ownIndex: round.ownIndex,
      isCreator: round.isCreator,
      bots: round.bots.map((b) => ({
        index: b.index,
        secret: bs58.encode(b.keypair.secretKey),
      })),
    };
    window.localStorage.setItem(ROUND_STORAGE_KEY, JSON.stringify(data));
  } catch {
    // storage may be unavailable; the round still plays in-memory
  }
}

export function clearRound(): void {
  if (typeof window !== "undefined") {
    window.localStorage.removeItem(ROUND_STORAGE_KEY);
  }
}

function loadPersisted(): PersistedRound | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(ROUND_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PersistedRound;
    if (!parsed.id || typeof parsed.ownIndex !== "number") return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function resumeRound(): Promise<Round | null> {
  const persisted = loadPersisted();
  if (!persisted) return null;
  const burner = getBurner();
  const id = new BN(persisted.id);
  const bots: BotSeat[] = persisted.bots.map((b) => ({
    index: b.index,
    keypair: Keypair.fromSecretKey(bs58.decode(b.secret)),
  }));
  const round: Round = {
    id,
    table: tablePda(id),
    seats: [0, 1, 2, 3].map((i) => seatPda(id, i)),
    authorities: [],
    bots,
    burner,
    teeToken: "",
    ownIndex: persisted.ownIndex,
    isCreator: persisted.isCreator,
  };
  const table = await fetchTableAny(round);
  if (table.seats[persisted.ownIndex]?.toBase58() !== burner.publicKey.toBase58()) {
    clearRound();
    return null;
  }
  round.authorities = table.seats;
  if (table.state >= 4) {
    clearRound();
    return null;
  }
  return round;
}

// ---------------------------------------------------------------------------
// table reads (base before delegation, TEE after)

const DELEGATION_PROGRAM_ID = "DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh";

export async function fetchTableAny(round: Round): Promise<Table> {
  const connection = await baseConnection();
  const info = await connection.getAccountInfo(round.table);
  if (info && info.owner.toBase58() === DELEGATION_PROGRAM_ID) {
    const { connection: tee } = await teeConnection(round.burner);
    return fetchTable(makeProgram(tee, round.burner), round.table);
  }
  try {
    return await fetchTable(makeProgram(connection, round.burner), round.table);
  } catch {
    const { connection: tee } = await teeConnection(round.burner);
    return fetchTable(makeProgram(tee, round.burner), round.table);
  }
}

export async function tableFor(round: Round): Promise<Table> {
  return fetchTableAny(round);
}

export async function ownSeat(round: Round): Promise<Seat> {
  const { connection: tee } = await teeConnection(round.burner);
  const program = makeProgram(tee, round.burner);
  try {
    return await fetchSeat(program, round.seats[round.ownIndex]);
  } catch {
    const connection = await baseConnection();
    return fetchSeat(makeProgram(connection, round.burner), round.seats[round.ownIndex]);
  }
}

/** Delegate all five accounts in one transaction. */
async function delegateBatch(
  connection: Connection,
  payer: Keypair,
  id: BN,
  accounts: PublicKey[],
): Promise<string> {
  const program = makeProgram(connection, payer);
  const ixs = [];
  for (let type = 0; type < 5; type++) {
    ixs.push(
      await program.methods
        .delegateAccount(id, type)
        .accounts({ pda: accounts[type], payer: payer.publicKey, validator: ER_VALIDATOR })
        .instruction(),
    );
  }
  const tx = new Transaction().add(...ixs);
  return sendAndConfirmTransaction(connection, tx, [payer], {
    commitment: "confirmed",
    maxRetries: 3,
  });
}

/** Create all five permissions in one transaction on the ER. */
async function permissionsBatch(
  teeProgram: any,
  tee: Connection,
  authority: Keypair,
  id: BN,
  table: PublicKey,
  seats: PublicKey[],
  authorities: PublicKey[],
): Promise<string> {
  const accounts = [table, ...seats];
  const ixs = [];
  for (let type = 0; type < 5; type++) {
    const pda = accounts[type];
    const members =
      type === 0 ? null : [{ flags: 1 | 2, pubkey: authorities[type - 1] }];
    ixs.push(
      await teeProgram.methods
        .initPermission(id, type, members)
        .accounts({
          permissionedAccount: pda,
          permission: permissionPdaFromAccount(pda),
          authority: authority.publicKey,
          permissionProgram: PERMISSION_PROGRAM,
          ephemeralVault: EPHEMERAL_VAULT,
          magicProgram: MAGIC_PROGRAM,
        })
        .instruction(),
    );
  }
  const tx = new Transaction().add(...ixs);
  return sendAndConfirmTransaction(tee, tx, [authority], {
    commitment: "confirmed",
    maxRetries: 3,
  });
}

async function fundBots(
  connection: Connection,
  from: Keypair,
  bots: BotSeat[],
): Promise<void> {
  if (!bots.length) return;
  const tx = new Transaction();
  for (const bot of bots) {
    tx.add(
      SystemProgram.transfer({
        fromPubkey: from.publicKey,
        toPubkey: bot.keypair.publicKey,
        lamports: 2_000_000,
      }),
    );
  }
  await sendAndConfirmTransaction(connection, tx, [from], { commitment: "confirmed" }).catch(
    () => undefined,
  );
}

async function waitLive(teeProgram: any, table: PublicKey): Promise<Table> {
  return waitFor(
    async () => {
      const t = (await fetchTable(teeProgram, table)) as Table;
      return t.state === 2 ? t : null;
    },
    25_000,
    600,
  );
}

// ---------------------------------------------------------------------------
// solo round (one click, bots fill seats 1-3)

export async function startSoloRound(
  onStep: (step: Step) => void,
): Promise<Round> {
  const burner = getBurner();
  const connection = await baseConnection();
  const step = (key: StepKey, label: string, status: Step["status"], extra?: Partial<Step>) =>
    onStep({ key, label, status, ...extra });

  step("fund", "FUND", "run");
  await ensureFunded(burner, connection);
  step("fund", "FUND", "done");

  const bots: BotSeat[] = [1, 2, 3].map((index) => ({
    index,
    keypair: Keypair.generate(),
  }));
  const authorities = [burner.publicKey, ...bots.map((b) => b.keypair.publicKey)];
  const id = new BN(Date.now());
  const table = tablePda(id);
  const seats = [0, 1, 2, 3].map((i) => seatPda(id, i));
  const program = makeProgram(connection, burner);

  step("table", "TABLE", "run");
  const tableSig = await program.methods
    .createTable(id, authorities, [1, 0, 0, 0])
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
  const delegateSig = await withRetry(() =>
    delegateBatch(connection, burner, id, [table, ...seats]),
  );

  const { connection: tee, token } = await teeConnection(burner);
  const teeProgram = makeProgram(tee, burner);
  await withRetry(() =>
    permissionsBatch(teeProgram, tee, burner, id, table, seats, authorities),
  );
  step("delegate", "PRIVATE SEATS", "done", { sig: delegateSig });

  step("deal", "DEAL", "run");
  const seed = Array.from(crypto.getRandomValues(new Uint8Array(32)));
  const dealSig = await withRetry(() =>
    teeProgram.methods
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
      .rpc(),
  );
  step("deal", "DEAL", "done", { sig: dealSig });

  await fundBots(connection, burner, bots);
  await waitLive(teeProgram, table);

  const round: Round = {
    id,
    table,
    seats,
    authorities,
    bots,
    burner,
    teeToken: token,
    ownIndex: 0,
    isCreator: true,
  };
  saveRound(round);
  return round;
}

/** Back-compat for the /dev page. */
export const startRound = startSoloRound;

// ---------------------------------------------------------------------------
// multiplayer lobby

/** Creator opens a table with seats 1-3 empty and shares the invite link. */
export async function createLobby(
  onStep: (step: Step) => void,
): Promise<Round> {
  const burner = getBurner();
  const connection = await baseConnection();
  const step = (key: StepKey, label: string, status: Step["status"], extra?: Partial<Step>) =>
    onStep({ key, label, status, ...extra });

  step("fund", "FUND", "run");
  await ensureFunded(burner, connection);
  step("fund", "FUND", "done");

  const empty = new PublicKey(EMPTY_AUTHORITY);
  const authorities = [burner.publicKey, empty, empty, empty];
  const id = new BN(Date.now());
  const table = tablePda(id);
  const seats = [0, 1, 2, 3].map((i) => seatPda(id, i));
  const program = makeProgram(connection, burner);

  step("table", "TABLE", "run");
  const tableSig = await program.methods
    .createTable(id, authorities, [1, 0, 0, 0])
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

  const round: Round = {
    id,
    table,
    seats,
    authorities,
    bots: [],
    burner,
    teeToken: "",
    ownIndex: 0,
    isCreator: true,
  };
  saveRound(round);
  return round;
}

/** Guest claims the first empty seat at a lobby table. */
export async function joinLobby(
  joinId: string,
  onStep: (step: Step) => void,
): Promise<Round> {
  const burner = getBurner();
  const connection = await baseConnection();
  const step = (key: StepKey, label: string, status: Step["status"], extra?: Partial<Step>) =>
    onStep({ key, label, status, ...extra });

  step("fund", "FUND", "run");
  await ensureFunded(burner, connection);
  step("fund", "FUND", "done");

  const id = new BN(joinId);
  const table = tablePda(id);
  const seats = [0, 1, 2, 3].map((i) => seatPda(id, i));
  const program = makeProgram(connection, burner);
  const current = await fetchTable(program, table);

  const existing = current.seats.findIndex(
    (s) => s.toBase58() === burner.publicKey.toBase58(),
  );
  let ownIndex = existing;
  if (ownIndex < 0) {
    if (current.state !== 0) throw new Error("this table has already started");
    const emptyIndex = current.seats.findIndex(
      (s, i) => i >= 1 && s.toBase58() === EMPTY_AUTHORITY,
    );
    if (emptyIndex < 0) throw new Error("this table is full");
    step("table", "TABLE", "run");
    await withRetry(() =>
      program.methods
        .claimSeat(id, emptyIndex)
        .signers([burner])
        .accounts({
          payer: burner.publicKey,
          table,
          seat: seats[emptyIndex],
          player: playerPda(burner.publicKey),
          systemProgram: SystemProgram.programId,
        })
        .rpc(),
    );
    step("table", "TABLE", "done");
    ownIndex = emptyIndex;
  }

  const round: Round = {
    id,
    table,
    seats,
    authorities: current.seats,
    bots: [],
    burner,
    teeToken: "",
    ownIndex,
    isCreator: current.creator.toBase58() === burner.publicKey.toBase58(),
  };
  saveRound(round);
  return round;
}

/** Creator fills empty seats with bots, delegates, deals. */
export async function startLobbyRound(
  round: Round,
  onStep: (step: Step) => void,
): Promise<Round> {
  const step = (key: StepKey, label: string, status: Step["status"], extra?: Partial<Step>) =>
    onStep({ key, label, status, ...extra });
  const connection = await baseConnection();
  const program = makeProgram(connection, round.burner);
  let current = await fetchTable(program, round.table);

  const bots: BotSeat[] = [...round.bots];
  step("table", "TABLE", "run");
  for (let i = 1; i < 4; i++) {
    if (current.seats[i].toBase58() === EMPTY_AUTHORITY) {
      const bot = Keypair.generate();
      await withRetry(() =>
        program.methods
          .fillSeat(round.id, i, bot.publicKey)
          .accounts({ payer: round.burner.publicKey, table: round.table, seat: round.seats[i] })
          .rpc(),
      );
      bots.push({ index: i, keypair: bot });
    }
  }
  current = await fetchTable(program, round.table);
  step("table", "TABLE", "done");

  step("delegate", "PRIVATE SEATS", "run");
  const delegateSig = await withRetry(() =>
    delegateBatch(connection, round.burner, round.id, [round.table, ...round.seats]),
  );
  const { connection: tee, token } = await teeConnection(round.burner);
  const teeProgram = makeProgram(tee, round.burner);
  await withRetry(() =>
    permissionsBatch(teeProgram, tee, round.burner, round.id, round.table, round.seats, current.seats),
  );
  step("delegate", "PRIVATE SEATS", "done", { sig: delegateSig });

  step("deal", "DEAL", "run");
  const seed = Array.from(crypto.getRandomValues(new Uint8Array(32)));
  const dealSig = await withRetry(() =>
    teeProgram.methods
      .deal(round.id, seed)
      .accounts({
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
        oracleQueue: ORACLE_QUEUE,
      })
      .rpc(),
  );
  step("deal", "DEAL", "done", { sig: dealSig });

  await fundBots(connection, round.burner, bots);
  await waitLive(teeProgram, round.table);

  const live: Round = {
    ...round,
    authorities: current.seats,
    bots,
    teeToken: token,
  };
  saveRound(live);
  return live;
}

// ---------------------------------------------------------------------------
// finish

/** Ring the bell, bring the state back, pay the winner. Safe to re-run. */
export async function finishRound(
  round: Round,
  onStep: (step: Step) => void,
): Promise<{ winner: number; sigs: Record<string, string> }> {
  const step = (key: StepKey, label: string, status: Step["status"], extra?: Partial<Step>) =>
    onStep({ key, label, status, ...extra });
  const sigs: Record<string, string> = {};
  const { connection: tee } = await teeConnection(round.burner);
  const teeProgram = makeProgram(tee, round.burner);
  const connection = await baseConnection();
  const baseProgram = makeProgram(connection, round.burner);
  const DELEGATION_PROGRAM = "DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh";

  let table: Table;
  try {
    table = await fetchTable(teeProgram, round.table);
  } catch {
    table = await fetchTable(baseProgram, round.table);
  }

  if (table.state === 2) {
    step("bell", "BELL", "run");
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
    // The TEE clock can lag wall time: retry until the bell agrees. Another
    // browser may ring it first — that is success, not failure.
    for (let attempt = 0; attempt < 25; attempt++) {
      try {
        sigs.bell = await teeProgram.methods.ringBell().accounts(ringAccounts).rpc();
        break;
      } catch (e) {
        const anyE = e as { message?: string; logs?: string[]; error?: { errorMessage?: string } };
        const msg = `${anyE?.message ?? ""} ${anyE?.error?.errorMessage ?? ""} ${(anyE?.logs ?? []).join(" ")} ${String(e)}`;
        if (/not live|not settled|already/i.test(msg)) {
          const refetched = await fetchTable(teeProgram, round.table).catch(() => null);
          if (refetched && refetched.state === 3) break;
          if (attempt >= 24) throw e;
        }
        await sleep(1000);
      }
    }
    step("bell", "BELL", "done", { sig: sigs.bell });
    table = await fetchTable(teeProgram, round.table).catch(() => table);
  }

  if (table.state === 3) {
    const info = await connection.getAccountInfo(round.table);
    if (info && info.owner.toBase58() === DELEGATION_PROGRAM) {
      step("undelegate", "REVEAL", "run");
      try {
        sigs.undelegate = await withRetry(() =>
          teeProgram.methods
            .undelegateTable(round.id)
            .accounts({
              payer: round.burner.publicKey,
              table: round.table,
              seat0: round.seats[0],
              seat1: round.seats[1],
              seat2: round.seats[2],
              seat3: round.seats[3],
            })
            .rpc(),
        );
      } catch (e) {
        // another client may have undelegated first; success either way
        const after = await connection.getAccountInfo(round.table);
        if (after && after.owner.toBase58() === DELEGATION_PROGRAM) throw e;
      }
      step("undelegate", "REVEAL", "done", { sig: sigs.undelegate });
    }
  }

  const settled = await waitFor(async () => {
    const info = await connection.getAccountInfo(round.table);
    if (!info) return null;
    if (info.owner.toBase58() === DELEGATION_PROGRAM) return null;
    const t = await fetchTable(baseProgram, round.table);
    return t.state === 3 || t.state === 4 ? t : null;
  }, 40_000, 1000);

  if (settled.state === 4) {
    clearRound();
    return { winner: settled.winner, sigs };
  }

  step("settle", "PAY", "run");
  const winner = settled.winner;
  try {
    sigs.settle = await withRetry(() =>
      baseProgram.methods
        .settle()
        .accounts({
          payer: round.burner.publicKey,
          table: round.table,
          winnerAccount: settled.seats[winner],
          pool: poolPda(),
        })
        .rpc(),
      2,
    );
  } catch (e) {
    // another client may have paid first; the receipt is the same
    const fresh = await fetchTable(baseProgram, round.table).catch(() => null);
    if (!fresh || fresh.state !== 4) throw e;
    clearRound();
    return { winner: fresh.winner, sigs };
  }
  step("settle", "PAY", "done", { sig: sigs.settle });
  clearRound();
  return { winner, sigs };
}

export async function potSol(): Promise<number> {
  return POT_SOL;
}

export async function roundSeconds(): Promise<number> {
  return ROUND_SECS;
}

export { PROGRAM_ID };
