# MilestoneVault — Security Review Notes

Scope: `on-chain/lib/milestone_vault/logic.ak` (registry + gate predicates),
composition with ContractsLibrary linear vesting, and off-chain builders.
Method: invariant-by-invariant review against `spec/PROTOCOL.md` §6–§7,
with each invariant pinned by at least one Aiken must-reject test.

## Invariant → enforcement → test

| Invariant | Enforcement point | Reject test |
|---|---|---|
| S0 sane registry | `datum_sane` at mint + every spend | `mint_rejects_insane_threshold`, `mint_rejects_duplicate_approvers`, `insane_zero_amount_fails` |
| G1 no approval, no claim | gate reads NFT-pinned registry ref input, checks `Approved` + `grant_id` | `gate_rejects_pending_milestone`, `gate_rejects_wrong_grant` |
| G2 beneficiary-only claims | gate requires beneficiary signature via `contracts_library/authorization.is_authorized` | `gate_rejects_unsigned_beneficiary` |
| G3 gate binds to vesting | zero-withdrawal check + ≥1 vesting-script input | `gate_rejects_nonzero_withdrawal`, `gate_rejects_without_vesting_input` |
| G4 registration-only certs | `validate_publish` allows register/unregister only | `publish_rejects_plain_delegation` |
| R1 decide once | spend requires `status == Pending` | `decide_rejects_already_decided` |
| R2 threshold signatures | count distinct approvers in `extra_signatories`; approvers strictly ascending (S0) | `approve_rejects_below_threshold` |
| R3 minimal mutation | continuation datum must equal expected datum; address/NFT/value preserved (`assets.match >=`) | `approve_rejects_tampered_continuation` |
| R4 evidence commitment | `Approve` requires 32-byte `evidence_hash`; sanity ties hash presence to status | `approve_rejects_short_evidence_hash` |
| V1 vesting guarantees | unmodified ContractsLibrary validator (its own spec I1–I7 + test suite) | upstream suite; devnet demo partial/full claims |

## Attack walk-throughs

**Fake registry.** An attacker creates their own registry UTxO claiming a
milestone is approved. The gate finds reference inputs by
`has_nft_strict(value, registry_policy, registry_token)` where the policy is
a gate parameter fixed at grant creation. Only the genuine registry script
can mint under that policy (one-shot, seed-bound), so a lookalike UTxO
cannot satisfy the check. Even with the genuine NFT, `grant_id` must match
the gate parameter, binding gate↔registry 1:1.

**Double satisfaction / merging across tranches.** Each tranche is a
separate vesting instance with its own datum (different schedule/amount).
Vesting's count-preserving continuation rule (spec §5.1) prevents merging
instances to over-release. The gate adds no new continuation surface: it
only reads a reference input, which the ledger guarantees is unspent and
immutable within the transaction.

**Approver signature replay.** Decisions consume the registry UTxO and
recreate it with a new datum; a signed decision transaction cannot be
replayed because its input no longer exists. `decided_at` is the validity
lower bound, so backdating a decision below the true inclusion slot is
impossible (the range must cover the inclusion slot).

**Threshold bypass via duplicate approvers.** S0 requires strictly
ascending approver keys; the planner enforces the same off-chain. Counting
list members present in `extra_signatories` therefore counts each distinct
signer once. The ledger itself deduplicates `extra_signatories`.

**Beneficiary griefing / forced claims.** Without G2, anyone could submit
claim transactions (paying fees themselves) to force streaming payouts or
burn the beneficiary's collateral expectations. G2 requires the
beneficiary's signature on every claim.

**Gate invoked outside vesting.** G3 requires a vesting-script input and a
zero withdrawal. The gate cannot be used as a standalone "approval oracle"
for other protocols, and it can never move reward funds (its account holds
only the refundable registration deposit, and withdrawals must be 0).

**Treasury clawback.** The treasury is the vesting `locker`: recovery is
impossible before `recovery_time > end_time` (vesting I5), and vested
amounts of approved milestones are claimable regardless of treasury wishes.
The treasury's only powers are funding and post-grace recovery.

**Malformed locks.** Vesting locks are not validated on-chain (vesting
spec §4.1). MilestoneVault's planner + `buildLockTx` reject malformed
schedules, underfunded bundles, and unprotected surplus before submission.
A malicious treasury locking malformed tranches harms only its own grant;
funds remain recoverable after `recovery_time` when the schedule is valid.

## Residual risks (accepted, documented)

- **Approver collusion ≥ threshold** can approve undelivered work. The
  protocol makes this permanently attributable (signatures + evidence
  hashes), which is the accountability mechanism; it cannot make collusion
  impossible. Mitigation path: DAO-effect approvals (roadmap).
- **Evidence availability** is off-chain. Hash commitments detect
  substitution but cannot force publication. Production deployments should
  pin evidence to content-addressed storage.
- **No approver rotation** in the MVP: lost approver keys shrink the
  effective approver set. Thresholds should be chosen with redundancy
  (e.g. 2-of-3). Settings-governed rotation is the first roadmap item.
- **Registration deposit** (2 ADA) for the gate credential is refundable
  via deregistration (G4 allows it); forgetting to deregister strands only
  the deposit, never grant funds.

## Execution-unit sanity

Aiken test traces report gate/registry execution well within Plutus V3
limits (largest observed: ~82M CPU steps for a full gate validation in the
test harness, vs. the 10B-step transaction budget). Claim transactions run
two scripts (vesting spend + gate withdraw); the devnet demo exercises the
real evaluation path through Yaci's evaluator.
