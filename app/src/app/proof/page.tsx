"use client";

import { PROGRAM_ID } from "@/lib/config";
import { baseExplorerUrl } from "@/lib/er";

const PRIVACY = {
  table: "AfLzu7TcQQCh6kVKNpBbNC7UECUkTqFYTe7yN5CGX8n1",
  create: "2tpv4tCAnEZCUpHsK2i1sg19xAJJV7QzFT8VYvztdQJ53y42MFNgNjBbALDajHdqqTJuPZCBdvmEHVsxghZ642xa",
  delegate: [
    "5dzQjMJN7roa4fuFo9dzBqzHjDTmmk3HsMWvyaV6tTbqAjjM1qnkvnm76cGf1U4sJHypW6fr4EriPrkwpqB1RKmC",
    "5Ldnc4aQYh21KHsjNFLRpKGvYh9cMCFy7d1CmdzGUfGow3megaQdJQUeJBMtu2SDea4UYwwGFrurfdurnbTPZyLz",
    "59wdsNkKLfKb4tErJMtAHgpLZka63WpKxxaPuMDB3YXNVViFEoAZTTZ8LetZCnZBA6DxM2G9wSn5uweEoMwZkeQk",
    "44rVToXe3idgqug7dwLnddC4BT1EChF945zo2fthojFATFL4XUbwdTMEP1A6H43m4tK4oAFy2wYazavmgppXzwYA",
    "28EsHv4y648eGhshsL72UxAu3BEhcSyUBu4DGSv9obY2jgYBNrNrJ14raijMkz7PdFoTKPGd9WZSv2w1KGyHjwTz",
  ],
  ownSeat: "119 bytes, owner = program",
  otherSeat: "empty (denied)",
};

const MULTI = {
  table: "9EkENGvMjsZspEt23tjCpGo9cxssHTAnJtN6ZLFmAJNP",
  claim: "xzP1f5QvsnXShq6XDGCao7sKUnshw9bAwAaDKBeKGmRH3nBdb79BujFpVKM5mnimBZBVf8jRDjMLro7GQpD5Gc5",
  deal: "33viWd7FSrsyGbEywNDGCL8JS5XqYzmWGdubbiggWbYJ5rQFbztQ3vRuQXgoxmorZsHsyh6cJpQjgJgYYwwAgNxw",
  ring: "2Z136ARU2jYYhUdXR6MFCbKMnbBe8PGkFfVDXbRwCWibkzgNws4i1uPKkUhXg6QKcrdAUAwACpXYLGKaquojWGgj",
  settle: "5sFJa1zD84RJ2Kiptb3PYhz4W21W6uwxCJ7fuTvNBxkPnXtiUkVPnJLj4S2J5utAvDi6E6V9it5FUZtRhBqjxWKc",
};

const ROUND = {
  table: "49m79fuKCCLgz778d1xkXaPT8gmzp2gvHHjP9kP9AJJ8",
  ring: "4vWjM8xFeGLkPBPzxDSkVT2ckmvLEB6yprgcbMoDfNsoPq5qi5X4V4vXH9U6ZJGHyQdJ7oXw32L7UmPNSYG7cuQB",
  undelegate: "2ZMwmVGgstWR1bnRhvVT5GrkUdF1fYBafmUKrqA3MHw1x9XtxpHb9o9YkTAqhUzRdmKzdrBBUw8Un53cjNHBZHDv",
  settle: "4Rjen8wYmgFqMZCyyNPLYjsSk4Cpt23792r92F8fjpBg6S7r7QdXbtFbWhf1Fw7dYuGjyNn2mgxVoGTWSRmL4f17",
};

export default function ProofPage() {
  return (
    <main className="min-h-dvh">
      <header className="bg-asphalt text-paper">
        <div className="mx-auto flex w-full max-w-5xl items-center justify-between px-5 py-3">
          <a href="/" className="flex items-baseline gap-1">
            <span className="display text-2xl">LEMON</span>
            <span className="display bg-lot px-1 text-2xl text-ink">LOT</span>
          </a>
          <span className="label text-paper/60">PROOF</span>
        </div>
      </header>

      <section className="mx-auto w-full max-w-5xl px-5 py-10">
        <p className="label mb-2 text-money">VERIFIED ON DEVNET</p>
        <h1 className="display text-5xl">Receipts</h1>
        <p className="mt-3 max-w-2xl text-[15px]">
          Every claim below is a devnet transaction or an account you can open yourself. The
          hands are private because the seats are private accounts on MagicBlock&apos;s TEE
          rollup — not because a server hides them.
        </p>

        <Block title="PROGRAM">
          <Row k="PROGRAM ID" v={PROGRAM_ID.toBase58()} href={`https://explorer.solana.com/address/${PROGRAM_ID.toBase58()}?cluster=devnet`} />
          <Row k="NETWORK" v="Solana devnet · MagicBlock devnet-tee" />
          <Row k="SOURCE" v="github.com/PhiBao/lemon-lot" href="https://github.com/PhiBao/lemon-lot" />
        </Block>

        <Block title="THE HANDS ARE PRIVATE">
          <Row k="TABLE" v={PRIVACY.table} href={`https://explorer.solana.com/address/${PRIVACY.table}?cluster=devnet`} />
          <Row k="CREATE" v={PRIVACY.create} href={baseExplorerUrl(PRIVACY.create)} />
          {PRIVACY_DELEGATES()}
          <div className="mt-3 border border-ink bg-paper-2 p-3 font-mono text-xs">
            <div className="label text-muted">RECORDED CHECK · docs/spike-privacy.txt</div>
            <div className="mt-2">OWN SEAT: {PRIVACY.ownSeat}</div>
            <div>OTHER SEAT: {PRIVACY.otherSeat}</div>
            <div className="mt-1 text-muted">
              Seat 0&apos;s authority reads its own account; the same RPC returns nothing for seat 1.
            </div>
          </div>
        </Block>

        <Block title="TWO HUMANS AT ONE TABLE">
          <Row k="TABLE" v={MULTI.table} href={`https://explorer.solana.com/address/${MULTI.table}?cluster=devnet`} />
          <Row k="SEAT CLAIM (GUEST BY LINK)" v={MULTI.claim} href={baseExplorerUrl(MULTI.claim)} />
          <Row k="VRF DEAL (ER TX)" v={`${MULTI.deal.slice(0, 24)}…`} />
          <Row k="BELL (ER TX)" v={`${MULTI.ring.slice(0, 24)}…`} />
          <Row k="SETTLE" v={MULTI.settle} href={baseExplorerUrl(MULTI.settle)} />
          <p className="mt-2 text-[15px]">
            A second human claimed seat 2 by link, traded with the host, and the round settled
            onchain. A second claim on the same seat was rejected. Recorded in{" "}
            <span className="font-mono">docs/spike-multi.json</span>.
          </p>
        </Block>

        <Block title="A ROUND THAT PAID OUT">
          <Row k="TABLE" v={ROUND.table} href={`https://explorer.solana.com/address/${ROUND.table}?cluster=devnet`} />
          <Row k="BELL (PRICES + SCORES)" v={`${ROUND.ring.slice(0, 24)}… · ER TX`} />
          <Row k="COMMIT + UNDELEGATE" v={`${ROUND.undelegate.slice(0, 24)}… · ER TX`} />
          <Row k="SETTLE (0.05 SOL TO THE WINNER)" v={ROUND.settle} href={baseExplorerUrl(ROUND.settle)} />
        </Block>

        <Block title="WHAT IS REAL">
          <li className="ml-4 list-disc text-[15px]">The deal is a MagicBlock VRF callback; the lots are written onchain.</li>
          <li className="ml-4 list-disc text-[15px]">Offers are real ER transactions signed by each seat&apos;s authority.</li>
          <li className="ml-4 list-disc text-[15px]">
            The bell reads four Pyth Lazer feeds on the ER and stores the prices it used. Bell and
            undelegate transactions execute inside the TEE rollup, so they are not on the base
            explorer; the base-layer settle transaction is.
          </li>
          <li className="ml-4 list-disc text-[15px]">The pot is devnet SOL; a human winner is paid, a practice win returns to the pool.</li>
          <li className="ml-4 list-disc text-[15px]">Bots are labelled PRACTICE and act through the same instructions.</li>
        </Block>

        <Block title="WHAT IS NOT">
          <li className="ml-4 list-disc text-[15px]">No mainnet, no real money. The pool is funded by the builder on devnet.</li>
          <li className="ml-4 list-disc text-[15px]">No accounts, no database: your burner key lives in your browser.</li>
        </Block>
      </section>
    </main>
  );
}

function PRIVACY_DELEGATES() {
  return (
    <>
      {PRIVACY.delegate.map((sig, i) => (
        <Row key={sig} k={i === 0 ? "DELEGATE ×5" : ""} v={sig.slice(0, 24) + "…"} href={baseExplorerUrl(sig)} />
      ))}
    </>
  );
}

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-10 border-t border-ink pt-4">
      <h2 className="label mb-3 text-stamp">{title}</h2>
      {children}
    </section>
  );
}

function Row({ k, v, href }: { k: string; v: string; href?: string }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-dotted border-ink/30 py-1.5">
      <span className="label text-muted">{k}</span>
      {href ? (
        <a className="label underline" href={href} target="_blank" rel="noreferrer">
          {v} ↗
        </a>
      ) : (
        <span className="label">{v}</span>
      )}
    </div>
  );
}
