"use client";

const SAMPLE = [
  { lot: "01", asset: "SOL", amount: "0.0090", face: "$0.50", dud: false },
  { lot: "02", asset: "BONK", amount: "279,000", face: "$0.50", dud: false },
  { lot: "03", asset: "WIF", amount: "4.8", face: "$0.50", dud: true },
  { lot: "04", asset: "JUP", amount: "2.7", face: "$0.50", dud: false },
];

export function SampleHand() {
  return (
    <div className="w-full max-w-sm">
      <div className="mb-2 flex items-center justify-between">
        <span className="label">YOUR HAND</span>
        <span className="label text-muted">COLLECTING: BONK 1/4</span>
      </div>
      <div className="grid grid-cols-2 gap-3">
        {SAMPLE.map((c) => (
          <div
            key={c.lot}
            className={`card relative flex aspect-[4/5] flex-col justify-between p-3 ${
              c.dud ? "hatch" : ""
            }`}
          >
            <div className="flex items-start justify-between">
              <span className="label text-muted">LOT {c.lot}</span>
              <span className="label">{c.asset}</span>
            </div>
            <div>
              <div className="display text-4xl leading-none">{c.amount}</div>
              <div className="label mt-1 text-muted">{c.face} FACE</div>
            </div>
            {c.dud && (
              <div className="absolute right-1 top-1/2 -translate-y-1/2">
                <span className="stamp text-2xl">AS-IS</span>
              </div>
            )}
          </div>
        ))}
      </div>
      <p className="label mt-3 text-muted">Sample hand. The stamp is yours alone.</p>
    </div>
  );
}
