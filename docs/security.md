# Security review — LEMON LOT

Reviewed at T20 against `AGENTS.md` §16. Each item: the concern, what the code does, and the
residual risk.

## Trust boundaries

| Boundary | What crosses it | Who is trusted |
|---|---|---|
| Browser → base layer | create/delegate/settle transactions | the burner key (in the player's browser) |
| Browser → TEE ER | offers, bell, permissions | MagicBlock's TEE validator (Intel TDX) |
| Program → oracle | price accounts | the MagicBlock Pyth Lazer feed (pinned addresses) |
| House → faucet | 0.05 SOL top-ups | the faucet key (server only, no program authority) |

The TEE validator can see private seat state while it executes. That is the product's trust
assumption and is stated in the README: privacy is against other players and the RPC, not
against the operator of the TEE.

## Instructions

| Instruction | Authorisation | Notes |
|---|---|---|
| `initialize_pool` | any signer, once (PDA init fails the second time) | params are fixed at creation |
| `fund_pool` | any signer | only adds lamports |
| `create_table` | creator signer | pool cap + 30 s per-authority cooldown + pot moved from the pool PDA only |
| `delegate_account` | any signer paying | PDA seeds checked by the delegation program; validator pinned by the client |
| `init_permission` | any signer paying | idempotent (skips if the permission exists); members are the seat authorities |
| `deal` | any signer | only from Lobby, or Dealing after 30 s; callback accounts fixed |
| `deal_callback` | VRF program (scoped identity PDA) | `#[vrf_callback]` validates the identity; state must be Dealing; seat.table_id must match |
| `make_offer` | `seat[from].authority` | one outgoing offer per seat; `from != to`; indices bounded; expiry 15 s |
| `cancel_offer` | `seat[from].authority` | only clears its own offer |
| `accept_offer` | `seat[to].authority` where `to = offers[from].to` | state live, before deadline, offer active and unexpired; lots swap; public faces follow |
| `ring_bell` | any signer | only after the deadline; prices pinned + owner-checked + fresh; seats revealed |
| `undelegate_table` | any signer | only when Settled; every seat must belong to the table |
| `settle` | any signer | only when Settled; winner account must equal `seats[winner]`; human → pot, bot → pool; state becomes Paid so it cannot pay twice |
| `void_table` | any signer | only from Lobby after one hour; pot returns to the pool |

## Findings

1. **Double payout — fixed by state machine.** `settle` requires `STATE_SETTLED` and writes
   `STATE_PAID`; a second call fails with `NotSettled`. Verified in `scripts/spike-settle.ts`
   (second settle reverts).
2. **Lamport source carries data — fixed.** The pool and table PDAs are program-owned accounts
   with data, so `system_program::transfer` rejects them ("from must not carry data"). Pot
   movements use `try_borrow_mut_lamports` on accounts the program owns.
3. **Arbitrary seat undelegation — fixed.** `undelegate_table` checks every seat's `table_id`
   against the table before committing, so a settled table cannot drag another table's seats
   off the rollup.
4. **Stale public faces — fixed.** Accepting an offer rewrites both `table.faces` entries, so
   the public board never advertises a lot that has moved.
5. **Oracle spoofing — mitigated.** Each feed address is a compile-time constant; the account
   owner must be the MagicBlock oracle program; the price must be positive and its
   `publish_time` within 60 s. The exponent is taken from the asset table, never from the
   account (the account's exponent field reads +8 on every feed).
6. **Integer math — checked.** Scores use `u128` multiplication with a fixed divisor exponent
   (SOL 11, BONK 9, WIF 8, JUP 8); `face_units_for` refuses zero units; lamport moves use
   `checked` arithmetic where values are computed.
7. **Offer replay — bounded.** Offers expire in 15 s and cannot be accepted after the deadline;
   acceptance clears the slot. A replayed acceptance fails because `active == 0`.
8. **Sybil / pool drain.** `create_table` is permissionless and the pool pays the pot, so the
   pool is the budget: 60 tables at 0.05 SOL. A per-authority 30 s cooldown limits burst spam;
   a determined attacker with many burners can still consume the pool. Accepted for a devnet
   demo; the mainnet design needs a funded-table allowlist or a paid entry.
9. **Faucet abuse.** Server-only key, no program authority, 0.05 SOL per request, one top-up
   per address under 0.03 SOL, 30 requests per IP per hour, and a small wallet balance. An
   attacker can still farm it from many IPs; the wallet is the cap. Accepted.
10. **Secret handling.** `.env` is gitignored; `.env.example` ships names only; `FAUCET_SECRET`
    is never exposed to the client (no `NEXT_PUBLIC_`); the deploy wallet is used only by
    build scripts; no key is printed by any script.
11. **Bot keys.** Practice bots are client-side keypairs generated per round; they hold at most
    0.002 SOL and sign only their own offers. They cannot touch the pot: `settle` pays only a
    seat with `is_human == 1`.
12. **Burner loss.** A player who clears browser storage loses the burner and any winnings in
    it. The UI shows the burner balance; there is no recovery flow. Accepted and documented.

12. **Program upgrade authority — disclosed.** The devnet program is an upgradeable BPF loader
    account controlled by one wallet (`6UPF…`). On devnet that is how the lobby instructions
    shipped. The mainnet design is a multisig upgrade authority or an immutable program.
    There is no instruction that lets the authority move a table's pot directly: `settle`
    pays only the recorded winner or the pool, and `set_max_tables` is capped at
    `>= tables_created`.

## Residual risks

- **TEE trust**: the operator can read private hands while executing. Stated in the README.
- **Compliance geofencing**: MagicBlock's Private ER blocks restricted jurisdictions at ingress.
  A player in a blocked region cannot play; the UI surfaces the RPC error.
- **Devnet availability**: public devnet RPCs drop blockhashes; the client retries setup and
  bell transactions. A dropped round can be finished later by anyone (permissionless).
- **Bots are not adversarial**: they follow a simple policy and never read private hands. They
  make the demo playable, not a benchmark.
