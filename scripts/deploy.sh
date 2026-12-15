#!/usr/bin/env bash
# Deploy the built program to devnet.
set -euo pipefail
cd "$(dirname "$0")/.."

export PATH="$HOME/.cargo/bin:$HOME/.local/bin:$HOME/.local/share/solana/install/active_release/bin:$PATH"
RPC_URL="${RPC_URL:-https://api.devnet.solana.com}"

if [ ! -f target/deploy/lemon_lot-keypair.json ]; then
  mkdir -p target/deploy
  cp .keys/lemon_lot-keypair.json target/deploy/
fi

solana program deploy target/deploy/lemon_lot.so \
  --program-id target/deploy/lemon_lot-keypair.json \
  --url "$RPC_URL" \
  --max-sign-attempts 40
