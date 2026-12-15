"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { BN } from "bn.js";
import { ASSETS, POT_SOL, ROUND_SECS, SEATS } from "@/lib/config";
import { getBurner } from "@/lib/burner";
import { baseConnection, finishRound, ownSeat, startRound, tableFor, type Round, type Step, type StepKey } from "@/lib/lifecycle";
import { fetchTable, makeProgram, type Seat, type Table } from "@/lib/program";
import { SeatColumn } from "@/components/SeatColumn";
import { CornerBanner } from "@/components/CornerBanner";
import { STATE_PANELS, type Phase } from "@/components/StatePanel";
import { PriceTicker } from "@/components/PriceTicker";
import { ReceiptPanel } from "@/components/ReceiptPanel";
import { SampleHand } from "@/components/SampleHand";
import { botTick } from "@/lib/bots";

const STEP_LABELS: [StepKey, string][] = [
  ["fund", "FUND"],
  ["table", "TABLE"],
  ["delegate", "PRIVATE SEATS"],
  ["deal", "DEAL"],
];

export default function Home() {
  const [phase, setPhase] = useState<Phase>("idle");
  const [steps, setSteps] = useState<Step[]>([]);
  const [round, setRound] = useState<Round | null>(null);
  const [table, setTable] = useState<Table | null>(null);
  const [seat, setSeat] = useState<Seat | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selection, setSelection] = useState<{ mine: number; seat: number; lot: number } | null>(null);
  const [events, setEvents] = useState<string[]>([]);
  const [now, setNow] = useState(() => Date.now());
  const [receipt, setReceipt] = useState<{ winner: number; sigs: Record<string, string> } | null>(null);
  const lastOffers = useRef<string>("");
  const tableRef = useRef<Table | null>(null);
  tableRef.current = table;
  const finishing = useRef(false);

  const onStep = useCallback((s: Step) => {
    setSteps((prev) => [...prev.filter((p) => p.key !== s.key), s]);
  }, []);

  async function sitDown() {
    setPhase("boot");
    setSteps([]);
    setError(null);
    setEvents([]);
    setReceipt(null);
    setSelection(null);
    finishing.current = false;
    try {
      const r = await startRound(onStep);
      setRound(r);
      const t = await tableFor(r);
      setTable(t);
      const s = await ownSeat(r);
      setSeat(s);
      setPhase("live");
    } catch (e) {
      setError((e as Error).message);
      setPhase("error");
    }
  }

  // clock
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, []);

  // poll the table and the private hand
  useEffect(() => {
    if (phase !== "live" || !round) return;
    let alive = true;
    const poll = async () => {
      try {
        const t = await tableFor(round);
        if (!alive) return;
        setTable(t);
        const s = await ownSeat(round);
        if (alive) setSeat(s);
        const key = t.offers.map((o, i) => `${i}:${o.active}:${o.to}:${o.give}:${o.want}`).join("|");
        if (key !== lastOffers.current) {
          const diff: string[] = [];
          const prev = lastOffers.current.split("|");
          t.offers.forEach((o, i) => {
            const tag = `${i}:${o.active}:${o.to}:${o.give}:${o.want}`;
            const before = prev.find((p) => p.startsWith(`${i}:`));
            if (!before || before !== tag) {
              if (o.active === 1) diff.push(`SEAT ${i + 1} OFFERS LOT 0${o.give + 1} FOR SEAT ${o.to + 1}'S LOT 0${o.want + 1}`);
            }
          });
          if (prev.length) setEvents((e) => [...diff, ...e].slice(0, 4));
          lastOffers.current = key;
        }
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

  // practice bots act on the table
  useEffect(() => {
    if (phase !== "live" || !round) return;
    let alive = true;
    const tick = async () => {
      const current = tableRef.current;
      if (!current || current.state !== 2) return;
      const seatIdx = [1, 2, 3][Math.floor(Math.random() * 3)];
      try {
        const note = await botTick(round, current, seatIdx);
        if (alive && note) setEvents((e) => [note, ...e].slice(0, 4));
      } catch (e) {
        if (alive) setEvents((ev) => [`BOT ${seatIdx + 1} ERR ${String((e as Error)?.message ?? e).slice(0, 90)}`, ...ev].slice(0, 4));
      }
    };
    const timer = setInterval(tick, 1400);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [phase, round]);

  // auto-ring at the deadline
  useEffect(() => {
    if (phase !== "live" || !table || !round || finishing.current) return;
    if (table.state !== 2) return;
    if (now / 1000 >= table.deadline.toNumber()) {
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
          const err = e as { message?: string; logs?: string[] };
          setError(err.message || (err.logs ? err.logs.slice(-1)[0] : String(e)));
          setPhase("error");
          finishing.current = false;
        });
    }
  }, [now, table, round, phase, onStep]);

  function pick(seatIdx: number, lotIdx: number) {
    if (phase !== "live" || !table || table.state !== 2) return;
    const seconds = Math.floor(now / 1000);
    if (seconds >= table.deadline.toNumber()) return;
    if (seatIdx === 0) {
      setSelection((prev) => (prev && prev.mine === lotIdx ? prev : { mine: lotIdx, seat: -1, lot: -1 }));
      return;
    }
    if (!selection) return;
    setSelection({ ...selection, seat: seatIdx, lot: lotIdx });
  }

  async function sendOffer() {
    if (!round || !table || !selection || selection.seat < 0) return;
    const { connection: tee, token } = await (await import("@/lib/er")).teeConnection(round.burner);
    const program = makeProgram(tee, round.burner);
    await program.methods
      .makeOffer(round.id, 0, selection.seat, selection.mine, selection.lot)
      .accounts({ payer: round.burner.publicKey, table: round.table, fromSeat: round.seats[0] })
      .rpc();
    setEvents((e) => [`YOU OFFER LOT 0${selection.mine + 1} FOR SEAT ${selection.seat + 1}'S LOT 0${selection.lot + 1}`, ...e].slice(0, 4));
    setSelection(null);
  }

  async function accept(fromSeat: number, give: number, want: number) {
    if (!round) return;
    const { connection: tee } = await (await import("@/lib/er")).teeConnection(round.burner);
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
    setEvents((e) => [`YOU TOOK SEAT ${fromSeat + 1}'S LOT 0${give + 1} FOR LOT 0${want + 1}`, ...e].slice(0, 4));
  }

  async function refuse(fromSeat: number) {
    if (!round) return;
    const { connection: tee } = await (await import("@/lib/er")).teeConnection(round.burner);
    const program = makeProgram(tee, round.burner);
    await program.methods
      .cancelOffer(round.id, fromSeat)
      .accounts({ payer: round.burner.publicKey, table: round.table, fromSeat: round.seats[fromSeat] })
      .rpc();
  }

  const secondsLeft = table && table.deadline.gt(new BN(0))
    ? Math.max(0, table.deadline.toNumber() - Math.floor(now / 1000))
    : ROUND_SECS;
  const incoming = table?.offers
    .map((o, i) => ({ seat: i, offer: o }))
    .filter(({ offer, seat }) => offer.active === 1 && offer.to === 0 && seat !== 0)
    .map(({ offer, seat }) => ({ seat, give: offer.give, want: offer.want })) ?? [];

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
              <span className="label text-muted">90 seconds · no wallet</span>
            </div>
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

      {(phase === "live" || phase === "closing") && table && seat && (
        <section className="mx-auto w-full max-w-6xl flex-1 px-5 py-6">
          <div className="mb-3 flex items-center justify-between">
            <div className="w-64">
              <CornerBanner seat={seat} />
            </div>
            <span className="label text-muted">
              {phase === "closing" ? "BELL RINGING" : "PICK ONE OF YOUR LOTS, THEN ONE OF THEIRS"}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {Array.from({ length: SEATS }, (_, i) => (
              <SeatColumn
                key={i}
                index={i}
                table={table}
                ownIndex={0}
                ownLots={i === 0 ? seat.lots : undefined}
                selected={
                  selection
                    ? i === 0
                      ? { seat: 0, lot: selection.mine }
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
              {incoming.map(({ seat: from, give, want }) => (
                <div key={from} className="flex flex-wrap items-center gap-3 border-t border-ink/20 py-2 first:border-0">
                  <span className="label">
                    SEAT {from + 1}: THEIR LOT 0{give + 1} FOR YOUR LOT 0{want + 1}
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
          receipt={receipt}
          onAgain={() => {
            setPhase("idle");
            setTable(null);
            setSeat(null);
            setReceipt(null);
          }}
        />
      )}

      {phase === "error" && (
        <section className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-5">
          <h2 className="display text-4xl text-stamp">{STATE_PANELS.error.title}</h2>
          <p className="label mt-2">{error ?? STATE_PANELS.error.copy}</p>
          <div className="mt-6 flex gap-3">
            <button className="btn" onClick={sitDown}>
              Try again
            </button>
            <button className="btn btn-outline" onClick={() => setPhase("idle")}>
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
