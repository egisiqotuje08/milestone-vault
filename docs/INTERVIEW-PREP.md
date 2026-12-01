# Interview Prep — alwaystrue Recorded Interview

Format per rules: at least one team member, recorded conversation about
what you are building (not an exam), during/after the hackathon.
Shortlisted teams also present live on 14 Dec. This sheet prepares the
human presenter (Bos / registered member). Agent cannot attend a live
video interview — this is the one step that needs a human on camera.

## 30-second pitch

"MilestoneVault makes Cardano grant money stream only for delivered work.
Tranches vest linearly through ContractsLibrary, but the beneficiary is
our gate script: claims pass only when M-of-N approvers recorded an
approval on-chain with the hash of the evidence they reviewed. Treasuries
get vesting smoothness with grant-committee accountability, and every
decision is permanently auditable."

## Likely questions → answers

**Why build on vesting instead of writing your own streaming contract?**
Vesting's schedule math and anti-merge defenses are spec'd and tested;
re-implementing them would add risk without adding value. The library's
pluggable credentials exist precisely so new authorization schemes compose
without forking. Our novelty is the gate + registry accountability layer.

**How does the gate know a milestone is approved?**
The claim transaction references the registry UTxO. The gate finds it by
its NFT under a pinned policy, checks the grant_id matches its parameter,
checks the milestone status is Approved, checks the beneficiary signed,
and checks a vesting input is present with a zero withdrawal. All five
checks are pinned by must-reject tests.

**What stops approvers from stealing funds?**
Approvers never touch funds. They can only flip Pending → Approved/Rejected
once, with threshold signatures, and the continuation datum must be the
exact minimal mutation. Funds move only through vesting Claim (to the
beneficiary, on schedule) or Cancel (to the treasury, after recovery).

**What if approvers collude?**
At/above threshold they can approve undelivered work — no contract can
prevent that. MilestoneVault makes collusion permanently attributable:
signatures and evidence hashes are on-chain forever. That's the
accountability mechanism, and our roadmap adds DAO-effect approvals so
token holders can be the approver set.

**What was friction in the toolkit?** (DevX feedback — they want this)
- ContractsLibrary's vesting README + spec made composition fast; the
  `authorizer` API hid withdraw-0 wiring completely.
- Friction: script-credential registration (the one-time stake cert) is
  easy to miss — our gate needed a `publish` handler; a checklist in the
  vesting usage guide ("script beneficiaries: register the credential,
  your script must handle certificates") would save every team an hour.
- cardano-init layout + `just test` aggregate is excellent for agents and
  humans alike; the Yaci template's graceful-skip pattern kept CI green.
- Datum encoding parity between Aiken types and MeshJS Data is manual;
  a codegen from blueprint schemas would remove a whole error class.

**What's next?** Settings-governed approver rotation, DAO-effect
approvals, multi-asset tranches, formal proofs over the spec's
must-accept conditions, and a hosted dashboard reading Preview/mainnet
registries.

**Business/real-world fit?** Catalyst and Intersect disburse hundreds of
grants; DAOs run contributor grants continuously. MilestoneVault drops
into existing multisig treasury workflows: the treasury key can be a
multisig script credential without protocol changes.

## Numbers to have ready

- 20 Aiken checks (must-accept + must-reject), 8 off-chain tests.
- Gate validation ≈ 82M CPU steps in harness (budget 10B/tx).
- Demo: 10 transactions, 2 expected rejections proven on-chain.
- Prize use: production hardening (rotation, DAO approvals, audit).
