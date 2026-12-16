"use client";

import BN from "bn.js";
import type { Offer, Table } from "@/lib/program";
import { LotCard } from "./LotCard";

type Props = {
  index: number;
  table: Table;
  ownIndex: number;
  ownLots?: { asset: number; units: BN; trueUnits: BN }[];
  onPick?: (seat: number, lot: number) => void;
  selected?: { seat: number; lot: number } | null;
  revealed: boolean;
};

export function SeatColumn({ index, table, ownIndex, ownLots, onPick, selected, revealed }: Props) {
  const isYou = index === ownIndex;
  const faces = table.faces?.[index] ?? [];
  const offer: Offer | undefined = table.offers?.[index];
  const price = table.prices ?? [];
  const offerOpen = offer && offer.active === 1;

  return (
    <section
      className={`flex flex-col gap-2 border p-2 ${
        isYou ? "border-2 border-ink bg-paper-2" : "border-ink/40"
      }`}
    >
      <header className="flex items-center justify-between">
        <span className="label">
          {isYou
            ? `SEAT ${index + 1} · YOU`
            : table.isHuman?.[index] === 1
              ? `SEAT ${index + 1} · HUMAN`
              : `SEAT ${index + 1} · PRACTICE`}
        </span>
      </header>

      <div className="grid grid-cols-2 gap-2">
        {faces.map((face, lot) => {
          const own = isYou ? ownLots?.[lot] : undefined;
          const dud = own ? !own.trueUnits.eq(own.units) : false;
          const rev = revealed ? table.revealed?.[index]?.[lot] : undefined;
          return (
            <LotCard
              key={lot}
              index={lot}
              asset={face.asset}
              units={face.units}
              price={price[face.asset]?.price ?? new BN(0)}
              exp={price[face.asset]?.exp ?? -8}
              dud={dud || (revealed && rev ? !rev.trueUnits.eq(face.units) : false)}
              selected={selected?.seat === index && selected?.lot === lot}
              revealed={revealed && !!rev}
              trueUnits={rev?.trueUnits}
              onClick={onPick ? () => onPick(index, lot) : undefined}
            />
          );
        })}
      </div>

      <div className="border-t border-ink/30 pt-1">
        {offerOpen ? (
          <span className="label text-muted">
            OFFER LOT 0{offer.give + 1} → SEAT {offer.to + 1} FOR 0{offer.want + 1}
          </span>
        ) : (
          <span className="label text-muted/60">NO OPEN OFFER</span>
        )}
      </div>
    </section>
  );
}
