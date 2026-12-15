# LEMON LOT

**A 90-second used-car lot for crypto.** Everyone is secretly collecting one coin, one of your four lots is a dud, and you trade your lemon away before the bell.

Built for **Solana Blitz v11 — Play the Market** (MagicBlock), December 2026.

- Program (devnet): `DJpcjhi1MPXw6ngCovTYBeKZydRh8s74XYNsxVMMLk8R`
- App: _deployed at T24_
- Status: in build.

> Full README (product, architecture, proof, running) lands at T21 per `AGENTS.md` §12.

## Repository layout

```
programs/lemon-lot   Anchor program (Rust)
app                  Next.js client
scripts              build, deploy, spike and verification scripts
docs                 diagrams and recorded evidence
```

## Build

The devnet cluster runs Agave 4.5.0, which requires SBPF v3. The Anchor CLI's bundled
platform-tools (v1.52) cannot emit v3, so the program is built with the standalone
`cargo-build-sbf` 4.5.0 (platform-tools v1.57) and deployed with the Agave 4.5.0 CLI.

```bash
./scripts/build.sh     # cargo-build-sbf --arch v3 + IDL
./scripts/deploy.sh    # solana program deploy to devnet
```
