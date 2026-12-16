"use client";

import BN from "bn.js";
import { ASSETS, POT_SOL } from "@/lib/config";
import type { Seat, Table } from "@/lib/program";
import { microToUsd } from "@/lib/program";

/** Build the shareable SVG from the finished table. No libraries. */
export function buildShareSvg(
  table: Table,
  seat: Seat | null,
  winner: number,
  ownIndex = 0,
): string {
  const W = 1200;
  const H = 630;
  const ink = "#12100E";
  const paper = "#F2ECDF";
  const lot = "#E3F04A";
  const stamp = "#C8321F";
  const price = table.prices ?? [];
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

  const cells: string[] = [];
  for (let s = 0; s < 4; s++) {
    const x = 60 + s * 275;
    cells.push(
      `<text x="${x}" y="300" font-family="monospace" font-size="16" fill="${ink}" opacity="0.6">SEAT ${s + 1}${s === winner ? " · SOLD" : ""}</text>`,
    );
    const faces = table.faces?.[s] ?? [];
    const revealed = table.revealed?.[s] ?? [];
    faces.forEach((face, l) => {
      const cx = x + (l % 2) * 130;
      const cy = 320 + Math.floor(l / 2) * 110;
      const rev = revealed[l];
      const dud = rev ? !rev.trueUnits.eq(face.units) : false;
      const units = rev ? rev.trueUnits : face.units;
      const usd = microToUsd(
        units
          .mul(price[face.asset]?.price ?? new BN(0))
          .div(
            new BN(10).pow(
              new BN(ASSETS[face.asset].decimals - (price[face.asset]?.exp ?? -8) - 6),
            ),
          ),
      );
      cells.push(
        `<g><rect x="${cx}" y="${cy}" width="118" height="96" fill="#E7DFCC" stroke="${ink}" stroke-width="2"/>` +
          `<text x="${cx + 10}" y="${cy + 24}" font-family="monospace" font-size="13" fill="${ink}" opacity="0.6">LOT 0${l + 1}</text>` +
          `<text x="${cx + 10}" y="${cy + 46}" font-family="monospace" font-size="15" fill="${ink}">${ASSETS[face.asset].name}</text>` +
          `<text x="${cx + 10}" y="${cy + 70}" font-family="monospace" font-size="16" fill="${ink}">${dud ? "AS-IS" : `$${usd.toFixed(2)}`}</text>` +
          `</g>`,
      );
    });
  }

  const youWon = winner === ownIndex;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <rect width="${W}" height="${H}" fill="${paper}"/>
  <rect x="0" y="0" width="${W}" height="70" fill="${ink}"/>
  <text x="40" y="46" font-family="Anton, Impact, sans-serif" font-size="30" fill="${paper}">LEMON</text>
  <rect x="146" y="18" width="86" height="34" fill="${lot}"/>
  <text x="154" y="46" font-family="Anton, Impact, sans-serif" font-size="30" fill="${ink}">LOT</text>
  <text x="${W - 40}" y="44" text-anchor="end" font-family="monospace" font-size="15" fill="${paper}" opacity="0.7">TABLE #${table.id.toString().slice(-5)} · POT ${POT_SOL.toFixed(3)} SOL</text>
  <text x="60" y="140" font-family="Anton, Impact, sans-serif" font-size="58" fill="${ink}">${esc(youWon ? "YOU TOOK THE POT." : `SEAT ${winner + 1} TOOK THE POT.`)}</text>
  <text x="60" y="190" font-family="monospace" font-size="17" fill="${ink}" opacity="0.65">EVERY LOT HAS A LEMON. ONE OF YOURS IS IT.</text>
  <line x1="60" y1="220" x2="${W - 60}" y2="220" stroke="${ink}" stroke-width="1"/>
  ${cells.join("\n  ")}
  <g transform="translate(${W - 250} 540) rotate(-8)">
    <rect x="0" y="0" width="170" height="54" fill="none" stroke="${stamp}" stroke-width="4"/>
    <text x="85" y="38" text-anchor="middle" font-family="Anton, Impact, sans-serif" font-size="34" fill="${stamp}">AS-IS</text>
  </g>
  <text x="60" y="590" font-family="monospace" font-size="13" fill="${ink}" opacity="0.55">SOLANA BLITZ v11 · MAGICBLOCK · DEVNET</text>
</svg>`;
}

export function downloadShareSvg(svg: string, name = "lemon-lot.svg") {
  const blob = new Blob([svg], { type: "image/svg+xml" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}
