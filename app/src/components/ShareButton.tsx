"use client";

import { buildShareSvg, downloadShareSvg } from "@/lib/share";
import type { Seat, Table } from "@/lib/program";

export function ShareButton({
  table,
  seat,
  winner,
  ownIndex = 0,
}: {
  table: Table;
  seat: Seat | null;
  winner: number;
  ownIndex?: number;
}) {
  return (
    <button
      className="btn btn-outline"
      onClick={() => downloadShareSvg(buildShareSvg(table, seat, winner, ownIndex))}
      type="button"
    >
      Share the hand
    </button>
  );
}
