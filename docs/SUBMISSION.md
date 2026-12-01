# Submission Draft — Cardano DevX Hackathon

Send to: contact@alwaystrue.io
From: dimas.ardiansyah@academiqo.biz.id (registered Luma email)
Window: 10 Dec 2026 12:00 UTC – 13 Dec 2026 18:00 UTC
Subject: Cardano DevX Hackathon Submission — MilestoneVault (Abyss Labs)

---

Hello alwaystrue team,

Abyss Labs submits **MilestoneVault** to the Cardano DevX Hackathon.

**Repository:** https://github.com/egisiqotuje08/milestone-vault

**Team:** Abyss Labs (solo) — Dimas Ardiansyah (dimas.ardiansyah@academiqo.biz.id), registered individually on Luma.

## What we built

MilestoneVault is milestone-gated grant vesting for Cardano treasuries.
Each grant tranche streams through an unmodified ContractsLibrary linear
vesting instance, but the vesting beneficiary is our gate script: a claim
succeeds only when M-of-N named approvers have recorded an approval in an
on-chain milestone registry, bound to the blake2b-256 hash of the evidence
bundle they reviewed. Rejected tranches return to the treasury after the
recovery time. The registry is a permanent public audit trail of who
approved what, when, and on which evidence.

## How it maps to the judging criteria

1. **Technical execution** — Spec-driven build (`spec/PROTOCOL.md` with
   invariants, threat model, must-accept conditions, mirroring
   ContractsLibrary conventions). Two new Aiken validators (registry +
   gate) compose the library's pluggable-credential design; typed MeshJS
   library + CLI off-chain.
2. **Innovation** — Streaming grants with delivery accountability: vesting
   smoothness without paying for time alone. Directly applicable to
   Catalyst/Intersect/DAO grant disbursement.
3. **Completion** — Full lifecycle verified end-to-end on a Yaci devnet:
   create → register gate → lock → claim-before-approval rejected →
   approve → partial claim → full claim → reject → recovery. CLI covers
   every action; a dashboard renders live grant status.
4. **Security** — Inherits vesting's guarantees (no over-release,
   anti-merge, schedule integrity); adds NFT-pinned registry reads, grant
   binding, beneficiary-only claims, duplicate-proof threshold signatures,
   minimal-mutation continuations, decide-once decisions. 20 Aiken
   must-accept/must-reject tests + 8 off-chain tests; see
   `docs/SECURITY.md`.
5. **Tools** — cardano-init monorepo layout with `just test` aggregate;
   ContractsLibrary vesting at the Compose layer (script beneficiary +
   authorizer); `contracts-library-aiken` authorization predicate reused
   on-chain; Yaci DevKit devnet loop.

## Toolkit usage

- **cardano-init**: project layout, Justfile aggregation, blueprint flow,
  Yaci devnet lifecycle (see `AGENTS.md`).
- **ContractsLibrary**: linear vesting (unmodified) for all tranche
  streaming; pluggable-credential composition for the gate;
  `contracts-library-aiken` authorization predicate in the gate validator.

## Try it

```bash
just test   # Aiken tests + off-chain tests + devnet lifecycle demo
```

Pre-existing open-source components are identified in the README
("What was built during the hackathon"). All MilestoneVault functionality
was built for this hackathon.

We are available for the recorded interview and, if shortlisted, the
14 December live presentation.

Best regards,
Dimas Ardiansyah
Abyss Labs
