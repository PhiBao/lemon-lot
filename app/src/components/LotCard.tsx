"use client";

import BN from "bn.js";
import { ASSETS } from "@/lib/config";
import { isDud, microToUsd, unitsToAmount } from "@/lib/program";

export type LotView = {
  index: number;
  asset: number;
  units: BN;
  price: BN;
  exp: number;
  dud?: boolean;
  selected?: boolean;
  target?: boolean;
  revealed?: boolean;
  trueUnits?: BN;
  onClick?: () => void;
};

export function LotCard({
  index,
  asset,
  units,
  price,
  exp,
  dud,
  selected,
  target,
  revealed,
  trueUnits,
  onClick,
}: LotView) {
  const faceUsd = microToUsd(units.mul(price).div(new BN(10).pow(new BN(ASSETS[asset].decimals - exp - 6))));
  const realUsd =
    revealed && trueUnits
      ? microToUsd(trueUnits.mul(price).div(new BN(10).pow(new BN(ASSETS[asset].decimals - exp - 6))))
      : null;
  const border = selected || target ? "outline outline-2 outline-lot" : "";

  return (
    <button
      type="button"
      onClick={onClick}
      className={`card relative flex aspect-[4/5] w-full flex-col justify-between p-3 text-left ${
        onClick ? "cursor-pointer hover:-translate-y-0.5" : ""
      } ${border}`}
      aria-pressed={selected || target}
    >
      <div className="flex items-start justify-between">
        <span className="label text-muted">LOT 0{index + 1}</span>
        <span className="label">{ASSETS[asset].name}</span>
      </div>
      <div>
        <div className="display text-3xl leading-none">
          {unitsToAmount((revealed && trueUnits ? trueUnits : units) as BN, asset)}
        </div>
        <div className="label mt-1 text-muted">
          {revealed && realUsd !== null ? `$${realUsd.toFixed(2)} TRUE` : `$${faceUsd.toFixed(2)} FACE`}
        </div>
      </div>
      {dud && (
        <div className="absolute inset-0 hatch rounded-none">
          <div className="absolute right-1 top-1/2 -translate-y-1/2">
            <span className="stamp text-xl">AS-IS</span>
          </div>
        </div>
      )}
    </button>
  );
}
