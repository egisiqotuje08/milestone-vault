# MilestoneVault — Cardano protocol project
# Layout follows the cardano-init monorepo convention (on-chain / off-chain /
# devnet / blueprint / spec). Top-level tasks aggregate build, test, clean.

default:
    @just --list

# --- On-chain (Aiken) ---
build-on-chain:
    @echo "▶ on-chain · building · Aiken"
    @just -f on-chain/Justfile build

test-on-chain:
    @echo "▶ on-chain · testing · Aiken"
    @just -f on-chain/Justfile test

# --- Off-chain (MeshJS) ---
build-off-chain:
    @echo "▶ off-chain · building · MeshJS"
    @just -f off-chain/Justfile build

test-off-chain:
    @echo "▶ off-chain · testing · MeshJS"
    @just -f off-chain/Justfile test

# --- Devnet (Yaci DevKit) ---
test-integration:
    @echo "▶ devnet · integration test · Yaci DevKit"
    @just -f devnet/Justfile test

# --- Aggregate tasks ---
build: build-on-chain build-off-chain
    @echo "✓ Build complete"

# Build the blueprint first (off-chain reads blueprint/plutus.json), then
# run each component's tests in role order.
test: build-on-chain test-on-chain test-off-chain test-integration
    @echo "  ✓  All tests passed  "

clean:
    just -f on-chain/Justfile clean
    just -f off-chain/Justfile clean
    just -f devnet/Justfile clean
    @echo "✓ Clean complete"
