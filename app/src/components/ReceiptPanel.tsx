"use client";

import { BN } from "bn.js";
import { ASSETS, POT_SOL, SEATS } from "@/lib/config";
import type { Seat, Table } from "@/lib/program";
import { microToUsd } from "@/lib/program";
import { baseExplorerUrl } from "@/lib/er";
import { ShareButton } from "./ShareButton";

type Props = {
  table: Table;
  seat: Seat | null;
  ownIndex?: number;
  receipt: { winner: number; sigs: Record<string, string> };
  onAgain: () => void;
};

function commentary(table: Table, ownIndex: number, winner: number): string {
  const dudSeats: number[] = [];
  for (let i = 0; i < SEATS; i++) {
    const revealed = table.revealed?.[i] ?? [];
    const faces = table.faces?.[i] ?? [];
    let duds = 0;
    revealed.forEach((rev, l) => {
      if (faces[l] && !rev.trueUnits.eq(faces[l].units)) duds++;
    });
    if (duds > 0) dudSeats.push(i);
  }
  const winnerName = winner === ownIndex ? "You" : `Seat ${winner + 1}`;
  const winnerScore = ((table.scores?.[winner]?.toNumber() ?? 0) / 1_000_000).toFixed(2);
  const names = dudSeats.map((i) => (i === ownIndex ? "you" : `Seat ${i + 1}`));
  const lemonLine =
    names.length === 0
      ? ""
      : names.length === 1
        ? `${names[0] === "you" ? "You were" : `${names[0]} was`} still holding a lemon when the bell rang.`
        : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]} were still holding a lemon when the bell rang.`;
  const youDud = dudSeats.includes(ownIndex);
  return `${winnerName} finished with $${winnerScore} in target lots. ${
    dudSeats.length ? lemonLine : "Every lemon got traded away."
  }${!youDud && winner === ownIndex ? " You got rid of yours." : ""}`;
}

export function ReceiptPanel({ table, seat, ownIndex = 0, receipt, onAgain }: Props) {
  const winner = receipt.winner;
  const youWon = winner === ownIndex;
  const price = table.prices ?? [];
  const myScore = table.scores?.[ownIndex]?.toNumber() ?? 0;
  const bestScore = table.scores?.[winner]?.toNumber() ?? 0;
  const winnerIsHuman = (table.isHuman?.[winner] ?? 0) === 1;

  return (
    <section className="mx-auto w-full max-w-6xl flex-1 px-5 py-8">
      <h2 className="display text-5xl">
        {youWon ? "You took the pot." : `Seat ${winner + 1} took the pot.`}
      </h2>
      <p className="label mt-2 max-w-xl text-muted">{commentary(table, ownIndex, winner)}</p>

      <div className="card mt-6 max-w-lg p-4 font-mono text-sm">
        <Row k="ROUND" v={`#${table.id.toString().slice(-5)}`} />
        <Row k="POT" v={`${POT_SOL.toFixed(3)} SOL`} />
        <Row
          k="WINNER"
          v={youWon ? `SEAT ${ownIndex + 1} (YOU)` : `SEAT ${winner + 1} (${winnerIsHuman ? "HUMAN" : "PRACTICE"})`}
        />
        <Row k="YOUR SCORE" v={seat ? `$${microToUsd(new BN(myScore)).toFixed(2)}` : "—"} />
        <Row k="BEST SCORE" v={`$${microToUsd(new BN(bestScore)).toFixed(2)}`} />
        <div className="my-2 border-t border-dashed border-ink/40" />
        <Row
          k="PAID"
          v={
            youWon
              ? `${POT_SOL.toFixed(3)} SOL`
              : winnerIsHuman
                ? `TO SEAT ${winner + 1}`
                : "TO THE POOL (PRACTICE SEAT)"
          }
        />
        {receipt.sigs.settle && (
          <a
            className="label underline"
            href={baseExplorerUrl(receipt.sigs.settle)}
            target="_blank"
            rel="noreferrer"
          >
            {receipt.sigs.settle.slice(0, 16)}… ↗
          </a>
        )}
        {receipt.sigs.bell && (
          <div className="label mt-1 text-muted">
            BELL ON THE ER: {receipt.sigs.bell.slice(0, 16)}…
          </div>
        )}
      </div>

      <div className="mt-6 flex flex-wrap gap-3">
        <button className="btn" onClick={onAgain}>
          Play again
        </button>
        <ShareButton table={table} seat={seat} winner={winner} ownIndex={ownIndex} />
        <a className="btn btn-outline" href="/proof">
          Proof
        </a>
      </div>

      <div className="mt-8 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {Array.from({ length: SEATS }, (_, i) => {
          const revealed = table.revealed?.[i] ?? [];
          const best = table.faces?.[i] ?? [];
          return (
            <div key={i} className={`border p-2 ${i === winner ? "border-2 border-money" : "border-ink/40"}`}>
              <span className="label">
                SEAT {i + 1} {i === winner ? "· SOLD" : ""}
                {i === ownIndex ? " · YOU" : ""}
              </span>
              <div className="mt-1 grid grid-cols-2 gap-1">
                {best.map((f, l) => {
                  const rev = revealed[l];
                  const dud = rev ? !rev.trueUnits.eq(f.units) : false;
                  const units = rev ? rev.trueUnits : f.units;
                  const usd = microToUsd(
                    units.mul(price[f.asset]?.price ?? new BN(0)).div(
                      new BN(10).pow(new BN(ASSETS[f.asset].decimals - (price[f.asset]?.exp ?? -8) - 6)),
                    ),
                  );
                  return (
                    <div key={l} className={`border border-ink/30 p-1 ${dud ? "hatch" : ""}`}>
                      <span className="label text-muted">{ASSETS[f.asset].name}</span>
                      <span className="label block">
                        {dud ? "AS-IS " : ""}${usd.toFixed(2)}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex items-center justify-between border-b border-dotted border-ink/30 py-1 last:border-0">
      <span className="label text-muted">{k}</span>
      <span className="label">{v}</span>
    </div>
  );
}
