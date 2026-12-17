# LEMON LOT

**A 60-second used-car lot for crypto.** Everyone is secretly collecting one coin, one of your four lots is a dud, and you trade your lemon away before the bell.

**Live app:** https://lemon-lot.vercel.app
**Proof (every claim is a devnet transaction):** https://lemon-lot.vercel.app/proof
**Repo:** https://github.com/PhiBao/lemon-lot
**Program (devnet):** [`DJpcjhi1MPXw6ngCovTYBeKZydRh8s74XYNsxVMMLk8R`](https://explorer.solana.com/address/DJpcjhi1MPXw6ngCovTYBeKZydRh8s74XYNsxVMMLk8R?cluster=devnet)

Built for **Solana Blitz v11 — Play the Market** (MagicBlock), December 2026.

## Try it in 60 seconds

1. Open https://lemon-lot.vercel.app — no wallet, no install. A burner key is created in your browser and the house faucet sends it devnet SOL.
2. Press **SIT DOWN**. In ~15 seconds you get four lots, a secret collection target, and one lot stamped **AS-IS** that only you can see.
3. Trade for 60 seconds — solo against practice bots in one click, or open a table and send a friend the invite link to claim a seat, then watch the bell reveal every hand and pay the winner **0.05 devnet SOL**.

The pot is real devnet SOL. The hands are private because the seats are private accounts on MagicBlock's TEE rollup — not because a server hides them.

## What it is

- **Who it is for:** crypto-native players who already trade, rip packs or play poker with friends — and who are tired of games where the house takes the edge.
- **The problem:** the social money games people have are extractive (gacha, packs, crash) or solitary (perps). There is no skill game where the fun is outsmarting other people over things you actually own, with information only you can see.
- **The value:** a 60-second negotiation where every hand hides one defect, every offer is public, and the market — real Pyth prices — decides what the hands are worth at the bell.
- **Why now:** this game cannot exist on a transparent chain. Every hand would be readable from account data. MagicBlock's Private Ephemeral Rollup makes hidden hands playable with real settlement for the first time; zero-fee ER makes hundreds of instant offers viable; VRF makes the deal fair.

### The rules, in three lines

1. You are secretly collecting one coin. Nobody knows which.
2. One of your four lots is a dud: it holds a fifth of its face value. Only you can see the stamp.
3. Swap lots with the other seats before the bell. At the bell every lot is revealed, valued at live prices, and the best set takes the pot.

## User experience

- **First action:** one click. No wallet connect, no signature prompts, no SOL required from the player.
- **Activation moment:** the deal — four cards flip, your target stamps in, and one card gets a red **AS-IS** stamp nobody else can see.
- **Primary workflow:** pick one of your lots → pick one of theirs → offer the swap. Offers are public (the table sees the negotiation); hands stay private. Incoming offers can be taken or refused.
- **Differentiation:** the opponent is not a chart. It is another person with a secret, and the price you agree on is the game.
- **Retention loop (post-hackathon):** rematches, daily featured tables, seasons, and collectible final hands.

## Innovation

What becomes possible that was not before:

- **Hidden hands with real settlement.** On Solana L1, a hidden hand is readable storage. On MagicBlock's Private ER, each seat is an account with a member list of one. The program can still score it; nobody else can read it.
- **Free, instant negotiation.** Hundreds of offers per round would be fee-bound and block-bound on L1. On the ER they are free and land in ~10 ms.
- **Provable fairness and live valuation.** The deal is a VRF callback; the bell reads four Pyth Lazer feeds inside the rollup and stores the prices it used.

This is not a wrapper: remove the private rollup and the game is not a worse game, it is not a game.

## Hackathon relevance

- **Event:** Solana Blitz v11 "Play the Market" — Entertainment Finance. No partner prizes or category tracks exist; the submission targets the overall placings and Wizardio's Choice.
- **Rubric mapping** (the event judges "creativity, technical depth, and how compellingly they showcase what's possible on Solana"):
  - *Creativity:* a market for lemons as a 60-second party game — not a prediction contest, not a pack rip, not an auction.
  - *Technical depth:* Private ER + access control, VRF deal, Pyth Lazer reads, permission flips at the reveal, program-owned pot accounting, permissionless settlement. Each primitive does a necessary job.
  - *Showcase:* one click to a live round; the reveal is the moment; the proof page is the receipt.
- **Sponsor integration map:** MagicBlock only (no other partners exist for this event).
  - Private ER + permissions — `programs/lemon-lot/src/lib.rs:203` (`init_permission`), `programs/lemon-lot/src/lib.rs:338` (`ring_bell` flips permissions public), `app/src/lib/lifecycle.ts:282` (`delegateBatch`), `app/src/lib/lifecycle.ts:306` (`permissionsBatch`)
  - VRF — `programs/lemon-lot/src/lib.rs:244` (`deal`), `programs/lemon-lot/src/lib.rs:290` (`deal_callback`)
  - Pyth Lazer price feeds — `programs/lemon-lot/src/prices.rs:20` (`read_price`), pinned accounts checked in `ring_bell`
  - Delegation / commit+undelegate — `programs/lemon-lot/src/lib.rs:182` (`delegate_account`), `programs/lemon-lot/src/lib.rs:561` (`undelegate_table`)
  - Settlement — `programs/lemon-lot/src/lib.rs:594` (`settle`)
  - Lobby seats (multiplayer) — `programs/lemon-lot/src/lib.rs:648` (`claim_seat`), `programs/lemon-lot/src/lib.rs:680` (`fill_seat`); invite link `/?join=<id>`
  - Onchain evidence — https://lemon-lot.vercel.app/proof

## Provenance

- **Built during the hackathon window** (15–22 December 2026). The repository was created on 15 December; every commit is part of the build.
- **AI assistance:** built with an AI coding agent under a written plan (`~/common/discovery/solana-blitz-v11/build/`), using MagicBlock's public documentation and the official `rock-paper-scissors` example as a reference for the permission pattern. No prior project code was reused.
- **Libraries:** Anchor, `ephemeral-rollups-sdk`, `@solana/web3.js`, `@coral-xyz/anchor`, Next.js, Tailwind. No starter template beyond `create-next-app`.

## Architecture

![Lemon Lot architecture: the pot sits in the Table PDA on Solana devnet, the table and four private seats live on MagicBlock's private ER, and Pyth and VRF feed the round](docs/architecture.svg)

*The pot lamports sit in the Table PDA on the base layer. The table state and four seats are delegated to MagicBlock's private ER: the table is public, each seat is readable by its owner only. At the bell, prices come in from Pyth, the seats flip public, and the table commits and undelegates so `settle` can pay the pot once on the base layer.*

- **No backend.** All state is onchain; the burner removes wallet friction; bots are client-side keypairs. One serverless route (`/api/faucet`) exists because a devnet key must stay secret and rate-limited.
- **The pot lives in the Table PDA** on the base layer. Game state is delegated for play; the bell commits and undelegates the table and seats, then settlement pays the pot on the base layer.
- **Public vs private:** the table (faces, offers, deadline) is public; each seat (lots, true units, target) is private to its authority; the bell flips every seat public to reveal.
- **Fair valuation:** lots are sized at deal time so each is worth ~$0.50 at the live price; the bell re-reads prices and scores each seat's target lots.
- **Failure handling:** every setup step retries; the bell is retried against clock skew; `ring_bell`, `undelegate_table` and `settle` are permissionless and idempotent, so an abandoned round can always be finished.

### Round sequence

![Lemon Lot round sequence: create table on base, delegate and set permissions on the private ER, VRF deal, 60 seconds of offers on the ER, ring the bell with Pyth prices, commit and undelegate, then settle the pot](docs/round-sequence.svg)

Diagram sources (editable HTML, exported to SVG): [`docs/diagrams/lemon-lot-architecture.html`](docs/diagrams/lemon-lot-architecture.html) · [`docs/diagrams/lemon-lot-round-sequence.html`](docs/diagrams/lemon-lot-round-sequence.html)

## Running

Prerequisites: Node 22+, pnpm, Rust 1.89+, Agave CLI 4.5.0, `cargo-build-sbf` 4.5.0 (platform-tools v1.57), Anchor CLI 1.0.2 for the IDL.

```bash
# program
./scripts/build.sh          # cargo-build-sbf --arch v3 + anchor idl build
./scripts/deploy.sh         # solana program deploy to devnet
pnpm tsx scripts/init-pool.ts   # create + fund the pot pool

# app
cd app
pnpm install
cp .env.example .env.local  # fill PROGRAM_ID + FAUCET_SECRET
pnpm dev                    # http://localhost:3000
```

Environment variables are documented in `.env.example` and `app/.env.example`. No secrets are committed.

Devnet is Agave 4.5.0 and accepts only SBPF v3; the Anchor-bundled platform-tools v1.52 cannot emit it, which is why the build goes through `cargo-build-sbf 4.5.0 --arch v3`.

## Verification — what is real

| Claim | Status |
|---|---|
| Private hands | **Real.** Private ER accounts with a one-member permission; recorded check: owner reads 119 bytes, a non-member read returns nothing (`docs/spike-privacy.txt`). |
| Fair deal | **Real.** MagicBlock VRF request + callback (`scripts/spike-deal.ts`). |
| Live prices | **Real.** Four Pyth Lazer feeds read on the ER at the bell and stored onchain. |
| Settlement | **Real.** 0.05 devnet SOL paid to the winner's burner (`docs/spike-settle.json`). |
| Practice bots | **Real actors**, labelled PRACTICE, client-side keys, never read another seat. |
| Money | **Devnet only.** No mainnet, no real funds. |
| Pool | **House-funded** on devnet (cap raised to 500 tables); a bot win returns the pot to the pool. |
| Multiplayer | **Real.** A second human claims a lobby seat by link (`claim_seat`), trades with the host, double-claim rejected (`scripts/spike-multi.ts`, `docs/spike-multi.json`). |
| Resume | **Real.** Refresh returns to the same hand (persisted round in localStorage); abandoned rounds settle via permissionless finish. |

## Security and reliability

See [`docs/security.md`](docs/security.md). Summary: every instruction checks its seat authority; offers expire in 15 s and cannot be replayed; the pot is paid once by state machine; oracle accounts are pinned, owner-checked and freshness-checked; the faucet key is server-only, capped per address and per IP; the deploy wallet never touches the app.

Known trust assumption: the TEE operator can read private hands while executing. Privacy is against other players and the RPC, not against the operator.

## Limitations and roadmap

- Devnet only; the pool is a finite house budget (cap 500 tables), not a business model. The program is upgradeable by one authority wallet on devnet — the mainnet design would put that behind a multisig or make the program immutable.
- Multiplayer needs the host's browser open to drive practice bots and to deal; guests can play without it.
- No accounts, profiles, seasons or leaderboards yet.
- Burner key lives in browser storage; clearing it loses the winnings held there.
- Bots are a simple policy, not a benchmark.
- Next: paid tables with a rake, sponsored pots, seasons, collectible final hands, and a mainnet deployment with a funded-table allowlist.
