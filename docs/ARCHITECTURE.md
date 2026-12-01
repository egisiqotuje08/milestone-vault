# MilestoneVault — Architecture Notes

## Composition map

MilestoneVault deliberately builds *on* ContractsLibrary rather than beside
it. Three composition points:

1. **Vesting as the streaming engine (Use layer).** Tranche locks, claims,
   and recoveries call `buildLockTx` / `buildClaimTx` / `buildCancelTx`
   from `@contracts-library/meshjs` unmodified. Schedule math, remainder
   preservation, and anti-merge defenses are inherited, not re-implemented.
2. **Gate as pluggable beneficiary (Compose layer).** The vesting datum
   names `Script(gate_hash)` as beneficiary. ContractsLibrary's
   authorization design (ARCHITECTURE §3) exists for exactly this: a new
   authorization scheme needs no library change, only an authorizer
   (`{ scriptCbor, redeemer }`) at claim time.
3. **Library predicates on-chain.** The gate reuses
   `contracts_library/authorization.is_authorized` for the beneficiary
   signature check, and the registry follows the settings/DAO pattern of
   NFT-threaded state UTxOs read via reference inputs (`has_nft_strict`,
   continuation-by-index, minimal-mutation datum equality).

## Parameter flow

```
seed UTxO ──▶ milestone_registry(seed, token) ──hash──▶ registry_policy
grant charter ──blake2b-256──▶ grant_id
vesting blueprint ──hash──▶ vesting_hash (22de5b9b…)
(registry_policy, token, grant_id, vesting_hash) ──▶ milestone_gate ──hash──▶ beneficiary credential
```

All derivation is deterministic and happens off-chain
(`off-chain/src/scripts.ts`); the chain only sees final scripts. One gate
instance serves exactly one grant, so grants are fully isolated: no shared
state, no cross-grant interference, and per-grant approver sets.

## Transaction shapes

| Action | Inputs | Reference inputs | Outputs | Scripts run |
|---|---|---|---|---|
| Create registry | seed + funding | — | registry UTxO (NFT + datum), change | registry mint |
| Register gate | funding | — | change | gate publish (cert) |
| Lock tranche | funding | — | vesting UTxO (inline datum), change | — (pure lock) |
| Approve/Reject | registry UTxO + funding | — | registry continuation (index 0), change | registry spend |
| Claim tranche | vesting UTxO + funding | registry UTxO | vesting continuation (partial) or none, change to beneficiary | vesting spend + gate withdraw |
| Recover tranche | vesting UTxO + funding | — | change to treasury | vesting spend (Cancel) |

## Why a registry UTxO instead of per-milestone UTxOs?

One registry per grant keeps approvals atomic and cheap to read (one
reference input serves every tranche claim), gives a single canonical
decision history, and mirrors how DAO/settings state is threaded in
ContractsLibrary. Per-milestone UTxOs would parallelize decisions but
fragment the audit trail and complicate the gate's grant binding. Decision
throughput is not a bottleneck for grants (decisions are rare); claim
throughput is unaffected because claims only *read* the registry.

## Alternatives considered

- **Fork vesting with a milestone field.** Rejected: duplicates audited
  schedule logic, loses upstream fixes, weaker Tools story.
- **Time-only tranches (plain vesting per milestone).** Rejected: pays for
  time, not delivery — the accountability gap is the whole problem.
- **Full DAO governance for approvals.** Deferred to roadmap: token-weighted
  voting is heavier than grant committees need; the gate's registry read
  can later accept DAO-effect outcomes without changing vesting wiring.
- **AMM/lending/stablecoin tracks.** Rejected for the hackathon window:
  oracle and liquidation surfaces cannot be completed and secured to the
  same standard in four days; milestone vesting maximizes
  completion × security × real-world applicability.
