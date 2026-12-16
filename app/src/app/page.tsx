"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { BN } from "bn.js";
import { EMPTY_AUTHORITY, POT_SOL, ROUND_SECS, SEATS } from "@/lib/config";
import {
  baseConnection,
  clearRound,
  createLobby,
  fetchTableAny,
  finishRound,
  friendlyError,
  joinLobby,
  ownSeat,
  rawError,
  resumeRound,
  startLobbyRound,
  startSoloRound,
  tableFor,
  type Round,
  type Step,
  type StepKey,
} from "@/lib/lifecycle";
import { fetchTable, makeProgram, type Seat, type Table } from "@/lib/program";
import { SeatColumn } from "@/components/SeatColumn";
import { CornerBanner } from "@/components/CornerBanner";
import { STATE_PANELS, type Phase } from "@/components/StatePanel";
import { PriceTicker } from "@/components/PriceTicker";
import { ReceiptPanel } from "@/components/ReceiptPanel";
import { SampleHand } from "@/components/SampleHand";
import { botTick } from "@/lib/bots";
import { teeConnection } from "@/lib/er";

const STEP_LABELS: [StepKey, string][] = [
  ["fund", "FUND"],
  ["table", "TABLE"],
  ["delegate", "PRIVATE SEATS"],
  ["deal", "DEAL"],
];

type OfferSnap = { active: number; to: number; give: number; want: number; expiry: number };
type PrivacyResult =
  | { status: "run" }
  | { status: "done"; ownBytes: number; otherIndex: number; otherReadable: boolean }
  | { status: "error"; message: string };

export default function Home() {
  const [phase, setPhase] = useState<Phase>("idle");
  const [steps, setSteps] = useState<Step[]>([]);
  const [round, setRound] = useState<Round | null>(null);
  const [table, setTable] = useState<Table | null>(null);
  const [seat, setSeat] = useState<Seat | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [selection, setSelection] = useState<{ mine: number; seat: number; lot: number } | null>(null);
  const [events, setEvents] = useState<string[]>([]);
  const [now, setNow] = useState(() => Date.now());
  const [receipt, setReceipt] = useState<{ winner: number; sigs: Record<string, string> } | null>(null);
  const [declined, setDeclined] = useState<number[]>([]);
  const [privacy, setPrivacy] = useState<PrivacyResult | null>(null);
  const [copied, setCopied] = useState(false);
  const lastOffers = useRef<OfferSnap[] | null>(null);
  const declinedRef = useRef<number[]>([]);
  const tableRef = useRef<Table | null>(null);
  tableRef.current = table;
  const finishing = useRef(false);
  const restored = useRef(false);

  const ownIndex = round?.ownIndex ?? 0;

  const onStep = useCallback((s: Step) => {
    setSteps((prev) => [...prev.filter((p) => p.key !== s.key), s]);
  }, []);

  const fail = useCallback((e: unknown) => {
    setError(e);
    setPhase("error");
  }, []);

  async function enterLive(r: Round) {
    const t = await tableFor(r);
    setTable(t);
    const s = await ownSeat(r);
    setSeat(s);
    setPhase("live");
  }

  // restore: join link first, then a persisted round
  useEffect(() => {
    if (restored.current) return;
    restored.current = true;
    (async () => {
      try {
        const params = new URLSearchParams(window.location.search);
        const join = params.get("join") || params.get("table");
        if (join && /^\d+$/.test(join)) {
          setPhase("boot");
          setSteps([]);
          const r = await joinLobby(join, onStep);
          setRound(r);
          const t = await fetchTableAny(r);
          setTable(t);
          if (t.state === 0 || t.state === 1) setPhase("lobby");
          else await enterLive(r);
          return;
        }
        const r = await resumeRound().catch(() => null);
        if (!r) return;
        setRound(r);
        const t = await tableFor(r).catch(() => null);
        if (!t) {
          setPhase("error");
          setError(new Error("THIS LOT WAS LEFT. FINISH IT BELOW."));
          return;
        }
        setTable(t);
        if (t.state === 0 || t.state === 1) setPhase("lobby");
        else await enterLive(r);
      } catch (e) {
        fail(e);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function sitDown() {
    setPhase("boot");
    setSteps([]);
    setError(null);
    setEvents([]);
    setReceipt(null);
    setSelection(null);
    setDeclined([]);
    declinedRef.current = [];
    setPrivacy(null);
    finishing.current = false;
    try {
      const r = await startSoloRound(onStep);
      setRound(r);
      await enterLive(r);
    } catch (e) {
      fail(e);
    }
  }

  async function openTable() {
    setPhase("boot");
    setSteps([]);
    setError(null);
    setEvents([]);
    setReceipt(null);
    setSelection(null);
    finishing.current = false;
    try {
      const r = await createLobby(onStep);
      setRound(r);
      setTable(await tableFor(r));
      setPhase("lobby");
    } catch (e) {
      fail(e);
    }
  }

  async function startFromLobby() {
    if (!round) return;
    setPhase("boot");
    setSteps([]);
    setError(null);
    try {
      const r = await startLobbyRound(round, onStep);
      setRound(r);
      await enterLive(r);
    } catch (e) {
      fail(e);
    }
  }

  async function finishLeft() {
    if (!round) return;
    setPhase("closing");
    finishing.current = true;
    try {
      const res = await finishRound(round, onStep);
      setTable(await tableFor(round));
      setReceipt(res);
      setPhase("settled");
    } catch (e) {
      fail(e);
      finishing.current = false;
    }
  }

  // clock
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, []);

  // lobby polling: wait for the host to deal
  useEffect(() => {
    if (phase !== "lobby" || !round) return;
    let alive = true;
    const poll = async () => {
      try {
        const t = await tableFor(round);
        if (!alive) return;
        setTable(t);
        if (t.state >= 2) {
          const s = await ownSeat(round).catch(() => null);
          if (alive && s) setSeat(s);
          if (t.state === 4) {
            setReceipt({ winner: t.winner, sigs: {} });
            setPhase("settled");
          } else {
            setPhase("live");
          }
        }
      } catch {
        // transient
      }
    };
    poll();
    const timer = setInterval(poll, 1200);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [phase, round]);

  // poll the table and the private hand
  useEffect(() => {
    if (phase !== "live" || !round) return;
    let alive = true;
    const poll = async () => {
      try {
        const t = await tableFor(round);
        if (!alive) return;
        setTable(t);
        if (t.state === 4) {
          setReceipt({ winner: t.winner, sigs: {} });
          setPhase("settled");
          return;
        }
        const s = await ownSeat(round);
        if (alive) setSeat(s);
        const snapshot: OfferSnap[] = t.offers.map((o) => ({
          active: o.active,
          to: o.to,
          give: o.give,
          want: o.want,
          expiry: o.expiry.toNumber(),
        }));
        const prev = lastOffers.current;
        if (prev) {
          const diffs: string[] = [];
          const nowSec = Math.floor(Date.now() / 1000);
          snapshot.forEach((o, i) => {
            const p = prev[i];
            if (!p) return;
            if (o.active === 1 && p.active !== 1) {
              diffs.push(`SEAT ${i + 1} OFFERS LOT 0${o.give + 1} FOR SEAT ${o.to + 1}'S LOT 0${o.want + 1}`);
            } else if (p.active === 1 && o.active !== 1) {
              if (declinedRef.current.includes(i)) diffs.push(`SEAT ${i + 1} OFFER REFUSED`);
              else if (p.expiry <= nowSec) diffs.push(`SEAT ${i + 1} OFFER EXPIRED`);
              else diffs.push(`SEAT ${i + 1} OFFER CLOSED`);
            }
          });
          if (diffs.length) setEvents((e) => [...diffs, ...e].slice(0, 4));
        }
        lastOffers.current = snapshot;
      } catch {
        // transient poll errors are not fatal
      }
    };
    poll();
    const timer = setInterval(poll, 1000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [phase, round]);

  // practice bots act on the table (creator's browser only)
  useEffect(() => {
    if (phase !== "live" || !round || !round.isCreator || !round.bots.length) return;
    let alive = true;
    const tick = async () => {
      const current = tableRef.current;
      if (!current || current.state !== 2) return;
      const botSeat = round.bots[Math.floor(Math.random() * round.bots.length)];
      try {
        const note = await botTick(round, current, botSeat);
        if (alive && note) setEvents((e) => [note, ...e].slice(0, 4));
      } catch (e) {
        if (alive)
          setEvents((ev) =>
            [`BOT ${botSeat.index + 1} ERR ${String((e as Error)?.message ?? e).slice(0, 90)}`, ...ev].slice(0, 4),
          );
      }
    };
    const timer = setInterval(tick, 1400);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [phase, round]);

  // auto-ring at the deadline (or when someone else rang it)
  useEffect(() => {
    if (phase !== "live" || !table || !round || finishing.current) return;
    const pastDeadline = table.state === 2 && now / 1000 >= table.deadline.toNumber();
    if (table.state === 3 || pastDeadline) {
      finishing.current = true;
      setPhase("closing");
      finishRound(round, onStep)
        .then(async (res) => {
          const connection = await baseConnection();
          const program = makeProgram(connection, round.burner);
          setTable(await fetchTable(program, round.table));
          setReceipt(res);
          setPhase("settled");
        })
        .catch((e) => {
          fail(e);
          finishing.current = false;
        });
    }
  }, [now, table, round, phase, onStep, fail]);

  function pick(seatIdx: number, lotIdx: number) {
    if (phase !== "live" || !table || table.state !== 2) return;
    const seconds = Math.floor(now / 1000);
    if (seconds >= table.deadline.toNumber()) return;
    if (seatIdx === ownIndex) {
      setSelection((prev) =>
        prev && prev.mine === lotIdx && prev.seat < 0 ? null : { mine: lotIdx, seat: -1, lot: -1 },
      );
      return;
    }
    if (!selection || selection.mine < 0) return;
    setSelection({ ...selection, seat: seatIdx, lot: lotIdx });
  }

  async function sendOffer() {
    if (!round || !table || !selection || selection.seat < 0) return;
    try {
      const { connection: tee } = await teeConnection(round.burner);
      const program = makeProgram(tee, round.burner);
      await program.methods
        .makeOffer(round.id, ownIndex, selection.seat, selection.mine, selection.lot)
        .accounts({ payer: round.burner.publicKey, table: round.table, fromSeat: round.seats[ownIndex] })
        .rpc();
      setEvents((e) =>
        [`YOU OFFER LOT 0${selection.mine + 1} FOR SEAT ${selection.seat + 1}'S LOT 0${selection.lot + 1}`, ...e].slice(0, 4),
      );
      setSelection(null);
    } catch (e) {
      fail(e);
    }
  }

  async function accept(fromSeat: number, give: number, want: number) {
    if (!round) return;
    try {
      const { connection: tee } = await teeConnection(round.burner);
      const program = makeProgram(tee, round.burner);
      await program.methods
        .acceptOffer(round.id, fromSeat)
        .accounts({
          payer: round.burner.publicKey,
          table: round.table,
          seat0: round.seats[0],
          seat1: round.seats[1],
          seat2: round.seats[2],
          seat3: round.seats[3],
        })
        .rpc();
      setDeclined((prev) => prev.filter((s) => s !== fromSeat));
      declinedRef.current = declinedRef.current.filter((s) => s !== fromSeat);
      setEvents((e) => [`YOU TOOK SEAT ${fromSeat + 1}'S LOT 0${give + 1} FOR LOT 0${want + 1}`, ...e].slice(0, 4));
    } catch (e) {
      fail(e);
    }
  }

  function refuse(fromSeat: number) {
    // Refusing is local: the offer simply expires onchain in 15 s.
    setDeclined((prev) => (prev.includes(fromSeat) ? prev : [...prev, fromSeat]));
    declinedRef.current = declinedRef.current.includes(fromSeat)
      ? declinedRef.current
      : [...declinedRef.current, fromSeat];
    setEvents((e) => [`YOU REFUSED SEAT ${fromSeat + 1}`, ...e].slice(0, 4));
  }

  async function checkPrivacy() {
    if (!round) return;
    setPrivacy({ status: "run" });
    try {
      const { connection: tee } = await teeConnection(round.burner);
      const otherIndex = (ownIndex + 1) % 4;
      const ownInfo = await tee.getAccountInfo(round.seats[ownIndex]);
      const otherInfo = await tee.getAccountInfo(round.seats[otherIndex]);
      setPrivacy({
        status: "done",
        ownBytes: ownInfo?.data.length ?? 0,
        otherIndex,
        otherReadable: !!otherInfo,
      });
    } catch (e) {
      setPrivacy({ status: "error", message: friendlyError(e) });
    }
  }

  const secondsLeft =
    table && table.deadline.gt(new BN(0))
      ? Math.max(0, table.deadline.toNumber() - Math.floor(now / 1000))
      : ROUND_SECS;
  const incoming =
    table?.offers
      .map((o, i) => ({ seat: i, offer: o }))
      .filter(
        ({ offer, seat }) =>
          offer.active === 1 && offer.to === ownIndex && seat !== ownIndex && !declined.includes(seat),
      )
      .map(({ offer, seat }) => ({ seat, give: offer.give, want: offer.want, expiry: offer.expiry.toNumber() })) ??
    [];

  // keyboard: A take, R refuse, Enter offer
  useEffect(() => {
    if (phase !== "live") return;
    const handler = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      if (key === "a" && incoming[0]) void accept(incoming[0].seat, incoming[0].give, incoming[0].want);
      else if (key === "r" && incoming[0]) refuse(incoming[0].seat);
      else if (key === "enter" && selection && selection.seat >= 0) void sendOffer();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, incoming, selection]);

  const inviteLink = round ? `${typeof window !== "undefined" ? window.location.origin : ""}/?join=${round.id.toString()}` : "";

  function seatLabel(i: number): string {
    if (!table) return `SEAT ${i + 1}`;
    const authority = table.seats[i]?.toBase58() ?? "";
    if (authority === EMPTY_AUTHORITY) return `SEAT ${i + 1} · OPEN`;
    if (i === ownIndex) return `SEAT ${i + 1} · YOU`;
    return table.isHuman[i] === 1 ? `SEAT ${i + 1} · HUMAN` : `SEAT ${i + 1} · PRACTICE`;
  }

  return (
    <main className="min-h-dvh flex flex-col">
      <header className="bg-asphalt text-paper">
        <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-4 px-5 py-3">
          <div className="flex items-baseline gap-1">
            <span className="display text-2xl">LEMON</span>
            <span className="display bg-lot px-1 text-2xl text-ink">LOT</span>
          </div>
          <div className="flex items-center gap-5">
            <span className={`label ${secondsLeft < 15 ? "text-stamp" : "text-paper"}`}>
              {String(Math.floor(secondsLeft / 60)).padStart(2, "0")}:{String(secondsLeft % 60).padStart(2, "0")}
            </span>
            <span className="label text-paper/70">POT {POT_SOL} SOL</span>
            <span className="label hidden text-paper/40 sm:inline">
              {table ? `#${table.id.toString().slice(-4)}` : "#—"}
            </span>
          </div>
        </div>
      </header>

      {phase === "idle" && (
        <section className="mx-auto grid w-full max-w-6xl flex-1 grid-cols-1 gap-10 px-5 py-10 md:grid-cols-[1.1fr_0.9fr] md:gap-14 md:py-16">
          <div className="flex flex-col justify-center">
            <p className="label mb-4 text-stamp">SOLD AS SEEN · NO REFUNDS</p>
            <h1 className="display text-[clamp(3rem,8vw,5.5rem)]">
              Every lot
              <br />
              has a lemon.
            </h1>
            <p className="display mt-2 text-[clamp(1.5rem,3.4vw,2.25rem)] text-muted">One of yours is it.</p>
            <ol className="mt-8 space-y-2 border-t border-ink pt-5">
              <li className="flex gap-3">
                <span className="label pt-1 text-stamp">01</span>
                <span className="text-[15px]">You&apos;re secretly collecting one coin. Nobody knows which.</span>
              </li>
              <li className="flex gap-3">
                <span className="label pt-1 text-stamp">02</span>
                <span className="text-[15px]">One of your four lots is a dud. Only you can see the stamp.</span>
              </li>
              <li className="flex gap-3">
                <span className="label pt-1 text-stamp">03</span>
                <span className="text-[15px]">Trade it away before the bell. The best set takes the pot.</span>
              </li>
            </ol>
            <div className="mt-8 flex flex-wrap items-center gap-4">
              <button className="btn" type="button" onClick={sitDown}>
                Sit down →
              </button>
              <button className="btn btn-outline" type="button" onClick={openTable}>
                Open a table
              </button>
              <span className="label text-muted">60 seconds · no wallet</span>
            </div>
            <p className="label mt-3 text-muted">
              OPEN A TABLE SENDS A LINK. FRIENDS CLAIM A SEAT, YOU DEAL.
            </p>
          </div>
          <div className="flex items-center justify-center">
            <SampleHand />
          </div>
        </section>
      )}

      {phase === "boot" && (
        <section className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-5">
          <h2 className="display text-4xl">SITTING YOU DOWN</h2>
          <p className="label mt-2 text-muted">Every lot has a lemon. One of yours is it.</p>
          <ol className="mt-6 space-y-2">
            {STEP_LABELS.map(([key, label]) => {
              const step = steps.find((s) => s.key === key);
              const status = step?.status ?? "wait";
              return (
                <li key={key} className="flex items-center gap-3 font-mono text-sm uppercase">
                  <span className={status === "done" ? "text-money" : status === "fail" ? "text-stamp" : "text-muted"}>
                    {status === "done" ? "✓" : status === "fail" ? "✗" : "…"}
                  </span>
                  <span>{label}</span>
                </li>
              );
            })}
          </ol>
        </section>
      )}

      {phase === "lobby" && round && table && (
        <section className="mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center px-5 py-10">
          <p className="label mb-2 text-stamp">TABLE #{table.id.toString().slice(-5)} · LOBBY</p>
          <h2 className="display text-5xl">
            {round.isCreator ? "Your table is open." : "You're seated."}
          </h2>
          <p className="label mt-2 text-muted">
            {round.isCreator
              ? "SEND THE LINK. EMPTY SEATS BECOME PRACTICE BOTS WHEN YOU DEAL."
              : "WAITING FOR THE HOST TO DEAL. KEEP THIS TAB OPEN."}
          </p>

          <ol className="mt-6 space-y-2 border-t border-ink pt-4">
            {[0, 1, 2, 3].map((i) => (
              <li key={i} className="flex items-center justify-between border-b border-dotted border-ink/30 py-1">
                <span className="label">{seatLabel(i)}</span>
                <span className="label text-muted">
                  {table.seats[i]?.toBase58() === EMPTY_AUTHORITY
                    ? "OPEN"
                    : i === ownIndex
                      ? "YOU"
                      : table.isHuman[i] === 1
                        ? "HUMAN"
                        : "PRACTICE"}
                </span>
              </li>
            ))}
          </ol>

          {round.isCreator && (
            <>
              <div className="mt-6 flex flex-wrap items-stretch gap-3">
                <input
                  readOnly
                  value={inviteLink}
                  className="min-w-64 flex-1 border border-ink bg-paper-2 px-3 py-2 font-mono text-xs"
                  aria-label="Invite link"
                  onFocus={(e) => e.target.select()}
                />
                <button
                  className="btn btn-outline"
                  type="button"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(inviteLink);
                      setCopied(true);
                      setTimeout(() => setCopied(false), 2000);
                    } catch {
                      // clipboard unavailable
                    }
                  }}
                >
                  {copied ? "Copied" : "Copy link"}
                </button>
              </div>
              <div className="mt-4">
                <button className="btn btn-lot" type="button" onClick={startFromLobby}>
                  Deal the round →
                </button>
                <span className="label ml-3 text-muted">EMPTY SEATS ARE FILLED WITH PRACTICE BOTS</span>
              </div>
            </>
          )}

          {!round.isCreator && (
            <p className="label mt-6 text-muted">
              {table.state === 1 ? "DEALING…" : "THE HOST DEALS WHEN READY."}
            </p>
          )}
        </section>
      )}

      {(phase === "live" || phase === "closing") && table && seat && (
        <section className="mx-auto w-full max-w-6xl flex-1 px-5 py-6">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <div className="w-64">
              <CornerBanner seat={seat} />
            </div>
            <span className="label text-muted">
              {phase === "closing" ? "BELL RINGING" : "PICK ONE OF YOUR LOTS, THEN ONE OF THEIRS"}
            </span>
            <button className="btn btn-outline" onClick={checkPrivacy} type="button">
              Check privacy
            </button>
          </div>

          {privacy && (
            <div className="card mb-4 p-3 font-mono text-xs">
              {privacy.status === "run" && <span className="label">READING THE TABLE AS ANOTHER SEAT…</span>}
              {privacy.status === "done" && (
                <>
                  <div>YOUR SEAT: READABLE BY YOU ({privacy.ownBytes} BYTES)</div>
                  <div>
                    SEAT {privacy.otherIndex + 1}:{" "}
                    {privacy.otherReadable ? (
                      <span className="text-stamp">READABLE — THIS SHOULD NOT HAPPEN</span>
                    ) : (
                      <span className="text-money">EMPTY — DENIED ON THE TEE RPC</span>
                    )}
                  </div>
                  <div className="mt-1 text-muted">
                    THE PROGRAM CAN SCORE EVERY HAND. OTHER PLAYERS AND THE RPC CANNOT READ YOURS.
                  </div>
                </>
              )}
              {privacy.status === "error" && <div className="text-stamp">{privacy.message}</div>}
            </div>
          )}

          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {Array.from({ length: SEATS }, (_, i) => (
              <SeatColumn
                key={i}
                index={i}
                table={table}
                ownIndex={ownIndex}
                ownLots={i === ownIndex ? seat.lots : undefined}
                selected={
                  selection
                    ? i === ownIndex
                      ? { seat: ownIndex, lot: selection.mine }
                      : { seat: i, lot: selection.lot }
                    : null
                }
                onPick={pick}
                revealed={table.state >= 3}
              />
            ))}
          </div>

          {incoming.length > 0 && phase === "live" && (
            <div className="mt-4 border-2 border-ink bg-paper-2 p-3">
              <div className="label mb-2 text-stamp">OFFER ON YOUR LOTS</div>
              {incoming.map(({ seat: from, give, want, expiry }) => (
                <div key={from} className="flex flex-wrap items-center gap-3 border-t border-ink/20 py-2 first:border-0">
                  <span className="label">
                    SEAT {from + 1}: THEIR LOT 0{give + 1} FOR YOUR LOT 0{want + 1} ·{" "}
                    {Math.max(0, expiry - Math.floor(now / 1000))}S LEFT
                  </span>
                  <button className="btn btn-lot" onClick={() => accept(from, give, want)}>
                    Take it
                  </button>
                  <button className="btn btn-outline" onClick={() => refuse(from)}>
                    Refuse
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="mt-4 flex flex-wrap items-center gap-4">
            <button
              className="btn btn-lot"
              disabled={!selection || selection.seat < 0 || selection.lot < 0}
              onClick={sendOffer}
            >
              Offer swap
            </button>
            <span className="label text-muted">
              {selection && selection.seat >= 0
                ? `LOT 0${selection.mine + 1} FOR SEAT ${selection.seat + 1}'S LOT 0${selection.lot + 1}`
                : "SELECT A LOT OF YOURS, THEN ONE OF THEIRS"}
            </span>
          </div>

          <div className="mt-4 border-t border-ink pt-3">
            {events.slice(0, 3).map((e, i) => (
              <p key={i} className="label py-0.5 text-muted first:text-ink">
                {e}
              </p>
            ))}
          </div>
        </section>
      )}

      {phase === "closing" && (
        <section className="fixed inset-0 flex items-center justify-center bg-paper/80">
          <span className="display text-8xl text-stamp">BELL</span>
        </section>
      )}

      {phase === "settled" && table && receipt && (
        <ReceiptPanel
          table={table}
          seat={seat}
          ownIndex={ownIndex}
          receipt={receipt}
          onAgain={() => {
            clearRound();
            setPhase("idle");
            setTable(null);
            setSeat(null);
            setReceipt(null);
            setRound(null);
          }}
        />
      )}

      {phase === "error" && (
        <section className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-5">
          <h2 className="display text-4xl text-stamp">{STATE_PANELS.error.title}</h2>
          <p className="label mt-2">{error ? friendlyError(error) : STATE_PANELS.error.copy}</p>
          {error !== null && rawError(error) !== friendlyError(error) ? (
            <details className="mt-3">
              <summary className="label cursor-pointer text-muted">DETAILS</summary>
              <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-all font-mono text-[11px] text-muted">
                {rawError(error)}
              </pre>
            </details>
          ) : null}
          <div className="mt-6 flex flex-wrap gap-3">
            {round ? (
              <button className="btn" onClick={finishLeft}>
                Finish the round
              </button>
            ) : (
              <button className="btn" onClick={sitDown}>
                Try again
              </button>
            )}
            <button
              className="btn btn-outline"
              onClick={() => {
                clearRound();
                setRound(null);
                setError(null);
                setPhase("idle");
              }}
            >
              Back
            </button>
          </div>
        </section>
      )}

      <footer className="border-t border-ink">
        <PriceTicker live />
      </footer>
    </main>
  );
}
