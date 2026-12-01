# AGENTS.md — MilestoneVault agent brief

MilestoneVault is a Cardano DeFi protocol: milestone-gated grant vesting.
A grant's tranches stream through ContractsLibrary linear vesting, but the
vesting beneficiary is the MilestoneVault gate script, which approves a
claim only when an on-chain milestone registry records an M-of-N approver
decision with a committed evidence hash.

## Layout (cardano-init monorepo convention)

- `spec/PROTOCOL.md` — protocol specification. Source of truth; read first.
- `on-chain/` — Aiken validators (`milestone_registry`, `milestone_gate`)
  plus reusable logic in `lib/milestone_vault/`. `aiken check` runs tests.
- `blueprint/plutus.json` — CIP-57 blueprint produced by `aiken build`.
- `off-chain/` — MeshJS library + CLI + devnet demo. Depends on
  `@contracts-library/meshjs` for vesting lock/claim/cancel builders.
- `devnet/` — Yaci DevKit lifecycle; `just test` runs the full demo.
- `web/` — static grant dashboard (renders `grantStatus` JSON).

## Commands

- `just test` — on-chain tests, off-chain tests, devnet integration demo.
- `just -f on-chain/Justfile test` — Aiken checks only.
- `just -f off-chain/Justfile demo` — lifecycle demo (needs running devnet).

## Rules for changes

- Spec first: behavior changes update `spec/PROTOCOL.md` invariants, then
  `on-chain/lib/milestone_vault/logic.ak`, then tests, then off-chain.
- Never weaken an invariant to make a test pass; fix the transaction.
- Datum field order in `types.ak` and `off-chain/src/datum.ts` must stay
  in lockstep; the codec round-trip test guards this.
- Vesting behavior comes from ContractsLibrary unmodified. Compose via
  credentials/authorizers; do not fork the vesting validator.
