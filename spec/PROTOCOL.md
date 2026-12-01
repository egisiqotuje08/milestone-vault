# MilestoneVault — Protocol Specification

> Status: Hackathon MVP · Contracts: `milestone_registry`, `milestone_gate`
> composed with ContractsLibrary `linear_vesting`. This document defines *what*
> the protocol does. Implementations are correct insofar as they match this
> spec. Structure mirrors the ContractsLibrary spec conventions so reviewers
> can audit MilestoneVault the same way they audit the library contracts.

## 1. Summary

**MilestoneVault** turns a DAO/treasury grant into *accountable streaming
money*. A grant is split into milestone tranches. Each tranche is locked in a
ContractsLibrary **linear vesting** instance that streams to the beneficiary
over the milestone window — but the vesting beneficiary is not a key. It is a
**script credential**: the MilestoneVault *gate* validator. The gate approves
a claim only when an on-chain **milestone registry** records that the
milestone was approved by a threshold of named approvers, with the hash of
the supporting evidence committed on-chain.

The result: funds stream smoothly like vesting, yet no tranche can move
before independent approvers attest — on-chain, permanently, and publicly —
that the work was delivered.

### Design choices

| Decision | Choice | Rationale |
|---|---|---|
| Streaming engine | ContractsLibrary linear vesting, unmodified | Battle-tested schedule math, double-satisfaction and merge defenses, formal spec. We compose, not re-implement. |
| Milestone gate | Vesting `beneficiary` = gate script credential (withdraw-0) | Uses the library's pluggable-credential design exactly as intended (ARCHITECTURE §3). The vesting validator needs no change. |
| Approval state | Single NFT-threaded registry UTxO | One canonical, reference-readable source of truth per grant (same pattern as DAO/settings state UTxOs). Approvals are cheap reference-input reads at claim time. |
| Approval rule | M-of-N named approvers (`threshold`) | Mirrors real grant committees; no token-weighted governance needed for grant oversight. |
| Evidence | `evidence_hash` = blake2b-256 of the evidence bundle | The chain stores a commitment, not documents; anyone can verify the off-chain evidence matches the approval. |
| Recovery | Vesting `Cancel` by locker after `recovery_time` | Unclaimed/rejected tranche funds return to the treasury after the grace period. Approvers cannot redirect funds; they can only unlock or withhold. |

## 2. Roles

- **Treasury (locker)**: funds the grant, locks each tranche, and may recover
  unclaimed remainders after each tranche's `recovery_time`. A key credential
  in the MVP; a multisig/DAO script credential composes without changes.
- **Beneficiary**: the grantee. Claims vested amounts from *approved*
  tranches. Must sign every claim (enforced by the gate), so nobody can
  force-claim on their behalf or grief their fees.
- **Approvers**: M-of-N named reviewers. They can approve or reject a pending
  milestone exactly once. They never touch funds directly.
- **Anyone**: may read the registry and verify evidence hashes. The registry
  is a permanent public accountability record; it is never burned.

## 3. State model

### 3.1 Registry datum (inline, CIP-32)

| Field | Type | Meaning |
|---|---|---|
| `grant_id` | `ByteArray` (32 bytes) | Unique grant identifier, `blake2b_256` of the grant charter. Binds gate ↔ registry. |
| `beneficiary` | `VerificationKeyHash` | The grantee key that must sign claims. |
| `approvers` | `List<VerificationKeyHash>` | Reviewer keys, strictly ascending, no duplicates. |
| `threshold` | `Int` | Approvals required, `1 ≤ threshold ≤ len(approvers)`. |
| `milestones` | `List<Milestone>` | Ordered milestones; `milestones[i].index == i`. |

`Milestone = { index, title_hash (32B), amount_lovelace (> 0), status, evidence_hash, decided_at }`
where `status ∈ {Pending, Approved, Rejected}`, `evidence_hash` is 32 bytes
when approved (empty while pending/rejected), and `decided_at` is the
approval transaction's validity lower bound in POSIX milliseconds (0 while
pending).

The registry UTxO holds exactly one registry NFT (policy = registry script
hash; name fixed at mint). The NFT is minted once, parameterized by a seed
UTxO that must be spent, so a grant has exactly one registry.

### 3.2 Tranche vesting instances

Tranche `i` is a linear-vesting UTxO whose datum sets:

- `beneficiary = Script(gate_hash)` where the gate is parameterized by
  `(registry_policy, registry_token, grant_id, vesting_hash)`,
- `locker = treasury credential`,
- `vesting = [(ada, amount_lovelace_i)]` (multi-asset bundles compose
  unchanged),
- `start_time/end_time` = the milestone streaming window,
- `recovery_time = end_time + grace` (strictly after `end_time`).

### 3.3 Redeemers

| Contract | Redeemer | Meaning |
|---|---|---|
| registry mint | `MintRegistry` | Create the registry NFT + UTxO (seed spent, datum sane). |
| registry spend | `Approve { index, evidence_hash, out_ix }` | Mark milestone approved; continuation at `out_ix`. |
| registry spend | `Reject { index, out_ix }` | Mark milestone rejected; continuation at `out_ix`. |
| gate withdraw | `ClaimMilestone { index }` | Authorize a vesting `Claim` for tranche `index`. |
| vesting spend | `Claim` / `Cancel` | ContractsLibrary actions, unchanged. |

## 4. Action set

### 4.1 Create grant

1. Treasury spends a seed UTxO, mints the registry NFT, and creates the
   registry UTxO with all milestones `Pending`. The mint validator checks
   the seed is spent, exactly one NFT is minted, and the created datum is
   sane (§6, S0).
2. Anyone registers the gate's stake credential once (the gate's `publish`
   handler allows registration/deregistration of its own credential; the
   deposit is refundable). Withdraw-0 claims cannot run before this.
3. Treasury locks each tranche with `buildLockTx` (beneficiary = gate
   script). Lock builders validate schedule and bundle coverage per the
   vesting spec §4.1.

### 4.2 Approve / Reject milestone

Spends the registry UTxO with `Approve`/`Reject`. Requires ≥ `threshold`
approver signatures, the milestone still `Pending`, a finite validity lower
bound (`decided_at`), and a continuation output at the same address holding
the NFT and the datum with *only* that milestone updated.

### 4.3 Claim tranche

Beneficiary spends the tranche vesting UTxO with `Claim`, invoking the gate
via withdraw-0 with `ClaimMilestone { index }`, referencing the registry UTxO
as a reference input, and signing the transaction. Partial claims stream:
the vesting validator keeps the unvested remainder locked under the same
datum (vesting spec §4.2). A claim for a pending or rejected milestone is
rejected by the gate.

### 4.4 Recover tranche

After `recovery_time`, the treasury spends the tranche with vesting `Cancel`
and recovers the remainder (e.g. rejected milestones, abandoned grants).

## 5. Determinism & time

All time reads use the finite lower bound of the transaction validity range,
exactly as the vesting contract does (vesting spec §5.2). `decided_at` is
therefore a *lower bound* on the true decision time; the ledger guarantees
inclusion at or after it. No wall-clock trust is introduced.

## 6. Invariants

- **S0 — Sane registry.** `grant_id` and every `title_hash` are 32 bytes;
  `approvers` is non-empty and strictly ascending; `1 ≤ threshold ≤
  len(approvers)`; `milestones` is non-empty, indexes match positions, every
  `amount_lovelace > 0`. Enforced at mint and re-checked on every spend.
- **G1 — No approval, no claim.** A gate invocation succeeds only if the
  referenced registry (matched by NFT + `grant_id`) records milestone
  `index` as `Approved`.
- **G2 — Beneficiary-only claims.** The gate requires the registry's
  `beneficiary` key in `extra_signatories`.
- **G3 — Gate binds to vesting.** The gate requires at least one input at
  the vesting script address, and a zero withdrawal amount; it cannot be
  invoked as a free-floating approval in unrelated transactions.
- **G4 — Registration-only certificates.** The gate's `publish` handler
  allows only registration/deregistration of its own stake credential
  (required once for withdraw-0). Delegation and all other certificates
  are refused; the gate never stakes or votes.
- **R1 — Decide once.** Only `Pending` milestones can transition, and only
  to `Approved` or `Rejected`. Decisions are irreversible on-chain.
- **R2 — Threshold approvals.** A decision requires at least `threshold`
  distinct approver signatures. Strictly-ascending approvers (S0) make
  double-counting one signature impossible.
- **R3 — Minimal mutation.** A registry spend changes only the decided
  milestone's `status`, `evidence_hash`, and `decided_at`. Grant terms,
  approvers, threshold, beneficiary, and all other milestones are preserved
  byte-for-byte; the NFT and address are preserved.
- **R4 — Evidence commitment.** `Approve` requires a 32-byte
  `evidence_hash`. The approval is cryptographically bound to a specific
  evidence bundle.
- **V1 — Vesting guarantees inherited.** No over-release, schedule
  integrity, anti-merge, and recovery timing hold exactly as in the vesting
  spec (I1–I7), with the gate as the beneficiary credential.

## 7. Threat model

### Defended

- **Claim before delivery.** Gate checks registry state by NFT reference
  input; a fake registry cannot satisfy `has_nft_strict` under the pinned
  policy, and `grant_id` binds the gate to one grant (G1).
- **Approver collusion below threshold / signature double-count.** Distinct
  signers counted against a strictly-ascending approver list (R2, S0).
- **Decision tampering.** Continuation datum must equal the expected
  minimal mutation; terms cannot be edited mid-grant (R3).
- **Third-party claim griefing.** Beneficiary signature required (G2);
  claimed funds flow to the beneficiary's change address.
- **Gate replay in foreign transactions.** Vesting-input requirement +
  zero-withdrawal check (G3). Even if invoked elsewhere, the vesting
  validator independently enforces schedule and remainder rules (V1).
- **Schedule attacks.** Inherited from vesting: floored linear release,
  validity-range time reading, count-preserving continuations (V1).
- **Treasury clawback of earned funds.** Vesting `Cancel` is impossible
  before `recovery_time > end_time`; vested-and-approved funds are the
  beneficiary's (vesting I5).

### Assumptions / out of scope

- **Approver honesty.** M-of-N approvers can approve undelivered work if
  they collude at/above threshold. The protocol makes collusion *visible and
  attributable* (signatures + evidence hashes are permanent), it does not
  make it impossible. Choose approvers accordingly.
- **Evidence availability.** The chain stores hashes; evidence bundles live
  off-chain (IPFS/HTTPS). Unavailable evidence weakens public verification
  but cannot move funds.
- **Lock correctness.** As in vesting §4.1, tranche locks are validated by
  off-chain builders, not on-chain. The reference builders reject malformed
  schedules and underfunded bundles.
- **Key management.** Lost beneficiary key ⇒ tranche funds recoverable by
  the treasury only after `recovery_time`. Lost approver keys ⇒ threshold
  must be reachable with remaining approvers; there is no approver rotation
  in the MVP (roadmap: settings-governed rotation).

## 8. Completeness (must-accept sketch)

- **Approve** accepts iff S0 holds for the input datum, the milestone is
  `Pending`, ≥ threshold approvers sign, `evidence_hash` is 32 bytes, the
  validity lower bound is finite, and output `out_ix` is the exact minimal
  mutation continuation holding the NFT at the same address.
- **Reject** accepts iff the same holds with status `Rejected`,
  `evidence_hash` preserved (empty), and `decided_at` set.
- **Gate** accepts iff the withdrawal amount is 0, a reference input carries
  the registry NFT with matching `grant_id` and milestone `index` Approved,
  the beneficiary signed, and ≥ 1 input sits at the vesting script address.
- **Claim/Cancel** completeness is inherited from the vesting spec §8.
