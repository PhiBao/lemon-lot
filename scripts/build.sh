#!/usr/bin/env bash
# Build the program for the devnet cluster (Agave 4.5.0 / SBPF v3) and emit the IDL.
set -euo pipefail
cd "$(dirname "$0")/.."

export PATH="$HOME/.cargo/bin:$HOME/.local/bin:$HOME/.local/share/solana/install/active_release/bin:$PATH"

mkdir -p target/deploy
if [ ! -f target/deploy/lemon_lot-keypair.json ] && [ -f .keys/lemon_lot-keypair.json ]; then
  cp .keys/lemon_lot-keypair.json target/deploy/
fi

cargo-build-sbf --arch v3 --manifest-path programs/lemon-lot/Cargo.toml
mkdir -p target/idl target/types
anchor idl build -o target/idl/lemon_lot.json -t target/types/lemon_lot.ts
echo "built: target/deploy/lemon_lot.so + target/idl/lemon_lot.json"
