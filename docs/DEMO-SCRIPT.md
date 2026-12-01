# MilestoneVault — Demo Script (live presentation, ~4 minutes)

Audience: hackathon judges. Goal: prove the lifecycle works on a real
chain (Yaci devnet) and that the gate actually rejects unauthorized claims.

## Setup (before presenting)

```bash
just -f devnet/Justfile dev     # terminal 1: persistent devnet
cd off-chain && npm install     # once
```

Open `web/index.html` in a browser tab (sample grant visible).

## Script

**0:00 — The problem (30s).** "Cardano treasuries disburse grants manually:
pay upfront with no accountability, or multisig tranches after off-chain
reviews nobody can audit. Vesting streams money for time, not delivery.
MilestoneVault streams money only for delivered, approved work."

**0:30 — Architecture (45s).** Show the README diagram. "Each tranche is an
unmodified ContractsLibrary vesting instance. The twist: the vesting
beneficiary is our gate script. Claims invoke the gate via withdraw-0; the
gate reads the milestone registry by reference input and approves only if
M-of-N approvers recorded an approval with an evidence hash. We composed
the library's pluggable credentials instead of forking vesting."

**1:15 — Live lifecycle (2m).** Run `just -f off-chain/Justfile demo` and
narrate the log lines as they appear:
- registry created, gate registered, tranches locked (tx hashes printed);
- **claim before approval → rejected** ("this is the gate doing its job —
  the transaction fails script evaluation, no funds move");
- approve milestone 0 (2-of-3 signatures + evidence hash);
- partial claim pays mid-window; full claim after vesting end;
- reject milestone 1; claim → rejected again;
- treasury recovers the rejected tranche after recovery time;
- final on-chain status: milestone 0 Approved, milestone 1 Rejected.

**3:15 — Dashboard + auditability (30s).** Switch to the dashboard tab.
"Every decision is permanent: who signed, when, and the hash of the
evidence they reviewed. A Catalyst voter or DAO member can verify a grant
without trusting the treasury's spreadsheets."

**3:45 — Close (15s).** "20 Aiken tests pin every invariant, the spec
mirrors ContractsLibrary conventions, and the roadmap composes settings
rotation and DAO-effect approvals. MilestoneVault turns grant disbursement
into accountable streaming money."

## Fallbacks

- Devnet slow to start: show `docs/DEMO-TRANSCRIPT.md` (recorded run with
  tx hashes) and run `aiken check` + `npm test` live instead.
- Asked about mainnet readiness: point to `docs/SECURITY.md` residual
  risks and the roadmap (rotation, DAO approvals, formal proofs).
