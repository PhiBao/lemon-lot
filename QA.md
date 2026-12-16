# Judge Q&A — LEMON LOT

Answers written against what was actually built. Short, honest, no marketing.

### 1. What is it, in one sentence, and who is it for?

**LEMON LOT is a 60-second trading table where every hand hides one dud and the best set takes the pot.**
It is for crypto-native players (22–30) who already trade, rip packs or play poker with friends — people who want a skill game with real stakes and no house edge, not another gacha.

### 2. What did you build during the hackathon, and what did you reuse?

- **Built:** the Anchor program (pool, table, private seats, VRF deal, offers, bell with Pyth reads, reveal, settle, void), the Next.js client (burner, TEE auth, round lifecycle, board, offers, bots, reveal, receipt, proof page, share card), the scripts, the design system and this documentation. Every commit is in the public repo.
- **Reused:** open-source libraries (Anchor, `ephemeral-rollups-sdk`, `@solana/web3.js`, Next.js, Tailwind) and MagicBlock's public documentation and `rock-paper-scissors` example as a reference for the permission pattern. No prior project code, no starter template beyond `create-next-app`.
- **AI:** built with an AI coding agent under a written plan; disclosed in the README.

### 3. How does it use each sponsor, and why is that integration necessary?

There is one sponsor in this event: MagicBlock. Every primitive does a job that cannot be removed.

- **Private Ephemeral Rollup + access control:** each of the four seats is a private account with a member list of one. The whole game is information asymmetry; on a transparent chain every hand is readable storage, so the game would not exist. The bell flips the permissions public to reveal.
- **Ephemeral Rollup:** offers are free and land in ~10 ms. A round has dozens of offers; on L1 each would be fee-bound and block-bound, and the negotiation would die.
- **VRF:** the deal (16 lots, each seat's secret target, one dud per hand) is a VRF callback — nobody, including us, can pick the hands.
- **Pyth Lazer feeds on the ER:** the bell reads four price feeds inside the rollup and stores the prices it used, so the final score is market-determined and auditable.
- **Delegation / commit + undelegate:** the table and seats run on the rollup; the pot lives in the Table PDA on the base layer the whole time and is paid after the state comes back.

### 4. What breaks first at scale, or what is the biggest known weakness?

**The pool.** `create_table` is permissionless and the house pays the 0.05 SOL pot, so the pool is the budget: the cap is now raised and the pool topped up on devnet, but at mainnet scale this needs paid entry or a funded-table allowlist; each authority also has a 30 s table cooldown. Second: the TEE operator can read private hands while executing — privacy is against other players and the RPC, not the operator. Third: the burner key lives in browser storage; clearing it loses any winnings held there (the round itself is onchain and resumable from the same burner).

### 5. Why you?

We built the thing we wanted to play: a market game where the opponent is a person with a secret, not a chart. The build shows the judgement the product needs — a narrow mechanic, a composed primitive stack, and a proof page instead of claims. The founder has shipped real-time consumer products and plays this category.

### 6. What happens after the hackathon?

- **Product:** seasons and daily featured tables, collectible final hands, streamer-hosted tables, and paid tables with a rake so the pot is player-funded rather than house-funded.
- **Distribution:** friend-group tables (the game needs other people), streamer reveals, and MagicBlock's builder pipeline (Forge) for the first 100 users.
- **Technical:** mainnet with a funded-table allowlist, a recovery crank for abandoned rounds, and a wallet-claim flow for winnings.
