"use client";

import { buildShareSvg, downloadShareSvg } from "@/lib/share";
import type { Seat, Table } from "@/lib/program";

export function ShareButton({ table, seat, winner }: { table: Table; seat: Seat | null; winner: number }) {
  return (
    <button
      className="btn btn-outline"
      onClick={() => downloadShareSvg(buildShareSvg(table, seat, winner))}
      type="button"
    >
      Share the hand
    </button>
  );
}
