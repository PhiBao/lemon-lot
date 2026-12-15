"use client";

import { ASSETS, LOTS } from "@/lib/config";
import type { Seat } from "@/lib/program";

export function CornerBanner({ seat }: { seat: Seat }) {
  const held = seat.lots.filter((l) => l.asset === seat.corner).length;
  return (
    <div className="border border-ink bg-lot px-2 py-1">
      <span className="label text-ink">
        COLLECTING: {ASSETS[seat.corner].name} {held}/{LOTS}
      </span>
    </div>
  );
}
