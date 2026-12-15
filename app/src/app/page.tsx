const SAMPLE = [
  { lot: "01", asset: "SOL", amount: "0.0065", face: "$0.49", dud: false },
  { lot: "02", asset: "BONK", amount: "40,000", face: "$0.50", dud: false },
  { lot: "03", asset: "WIF", amount: "0.9", face: "$0.49", dud: true },
  { lot: "04", asset: "JUP", amount: "1.2", face: "$0.50", dud: false },
];

export default function Home() {
  return (
    <main className="min-h-dvh flex flex-col">
      <header className="bg-asphalt text-paper">
        <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-4 px-5 py-3">
          <div className="flex items-baseline gap-1">
            <span className="display text-2xl tracking-tight">LEMON</span>
            <span className="display bg-lot px-1 text-2xl text-ink">LOT</span>
          </div>
          <div className="flex items-center gap-4">
            <span className="label text-paper/70">DEVNET</span>
            <span className="label hidden text-paper/70 sm:inline">POT 0.05 SOL</span>
            <span className="label text-paper/40">#—</span>
          </div>
        </div>
      </header>

      <section className="mx-auto grid w-full max-w-6xl flex-1 grid-cols-1 gap-10 px-5 py-10 md:grid-cols-[1.1fr_0.9fr] md:gap-14 md:py-16">
        <div className="flex flex-col justify-center">
          <p className="label mb-4 text-stamp">SOLD AS SEEN · NO REFUNDS</p>
          <h1 className="display text-[clamp(3rem,8vw,5.5rem)]">
            Every lot
            <br />
            has a lemon.
          </h1>
          <p className="display mt-2 text-[clamp(1.5rem,3.4vw,2.25rem)] text-muted">
            One of yours is it.
          </p>

          <ol className="mt-8 space-y-2 border-t border-ink pt-5">
            <li className="flex gap-3">
              <span className="label pt-1 text-stamp">01</span>
              <span className="text-[15px]">
                You&apos;re secretly collecting one coin. Nobody knows which.
              </span>
            </li>
            <li className="flex gap-3">
              <span className="label pt-1 text-stamp">02</span>
              <span className="text-[15px]">
                One of your four lots is a dud. Only you can see the stamp.
              </span>
            </li>
            <li className="flex gap-3">
              <span className="label pt-1 text-stamp">03</span>
              <span className="text-[15px]">
                Trade it away before the bell. The best set takes the pot.
              </span>
            </li>
          </ol>

          <div className="mt-8 flex flex-wrap items-center gap-4">
            <button className="btn" type="button">
              Sit down →
            </button>
            <span className="label text-muted">90 seconds · no wallet</span>
          </div>
        </div>

        <div className="flex items-center justify-center">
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
            <p className="label mt-3 text-muted">
              Sample hand. The stamp is yours alone.
            </p>
          </div>
        </div>
      </section>

      <footer className="border-t border-ink">
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-2 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <span className="label text-muted">
            SOL / BONK / WIF / JUP · live prices at the bell
          </span>
          <span className="label text-muted">
            Solana Blitz v11 · MagicBlock
          </span>
        </div>
      </footer>
    </main>
  );
}
