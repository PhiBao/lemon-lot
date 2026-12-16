"use client";

import { useState } from "react";
import { Buffer } from "buffer";
import { startRound, finishRound, tableFor, ownSeat, type Round, type Step } from "@/lib/lifecycle";
import type { Seat, Table } from "@/lib/program";

if (typeof window !== "undefined") {
  (window as unknown as { Buffer?: typeof Buffer }).Buffer ||= Buffer;
}

export default function DevClient() {
  const [steps, setSteps] = useState<Step[]>([]);
  const [round, setRound] = useState<Round | null>(null);
  const [table, setTable] = useState<Table | null>(null);
  const [seat, setSeat] = useState<Seat | null>(null);
  const [log, setLog] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const push = (line: string) => setLog((l) => [...l, line]);
  const onStep = (s: Step) =>
    setSteps((prev) => {
      const next = prev.filter((p) => p.key !== s.key);
      return [...next, s];
    });

  async function sit() {
    setBusy(true);
    setSteps([]);
    setLog([]);
    try {
      const r = await startRound(onStep);
      setRound(r);
      push(`table ${r.table.toBase58()}`);
      setTable(await tableFor(r));
      setSeat(await ownSeat(r));
    } catch (e) {
      push(`ERR ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  }

  async function bell() {
    if (!round) return;
    setBusy(true);
    try {
      const res = await finishRound(round, onStep);
      push(`winner ${res.winner}`);
      setTable(await tableFor(round));
    } catch (e) {
      push(`ERR ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="min-h-dvh p-6 font-mono text-sm">
      <h1 className="display mb-4 text-3xl">DEV — round lifecycle</h1>
      <div className="mb-4 flex gap-3">
        <button className="btn" onClick={sit} disabled={busy}>
          Sit down
        </button>
        <button className="btn btn-outline" onClick={bell} disabled={busy || !round}>
          Ring the bell
        </button>
      </div>
      <ol className="mb-4 space-y-1">
        {steps.map((s) => (
          <li key={s.key}>
            {s.status === "done" ? "✓" : s.status === "fail" ? "✗" : "…"} {s.label}
            {s.sig ? ` ${s.sig.slice(0, 12)}…` : ""}
          </li>
        ))}
      </ol>
      <pre className="mb-4 overflow-auto text-xs">{JSON.stringify(log, null, 2)}</pre>
      {seat && (
        <pre className="mb-4 overflow-auto text-xs">
          corner {seat.corner} lots{" "}
          {seat.lots.map((l) => `${l.asset}:${l.units.toString()}/${l.trueUnits.toString()}`).join(" ")}
        </pre>
      )}
      {table && (
        <pre className="overflow-auto text-xs">
          state {table.state} winner {table.winner} scores{" "}
          {table.scores.map((s) => s.toString()).join(",")}
        </pre>
      )}
    </main>
  );
}
