# MilestoneVault — Milestone-Gated Grant Vesting on Cardano

**Team:** Abyss Labs (solo entry) · **Contact:** dimas.ardiansyah@academiqo.biz.id
**Hackathon:** Cardano DevX Hackathon (alwaystrue × Input Output) · **Toolkit:** cardano-init layout, ContractsLibrary linear vesting, Aiken, MeshJS, Yaci DevKit

## The problem

Cardano's treasury funds thousands of grants (Catalyst, Intersect, DAO treasuries), yet grant disbursement is still mostly manual: treasuries either pay upfront (no accountability) or release tranches by multisig after off-chain reviews (slow, opaque, and impossible to audit after the fact). Plain vesting streams money smoothly but pays for time, not delivery.

## The solution

MilestoneVault makes grant money **stream only for delivered work**:

1. A grant is split into milestone tranches. Each tranche is locked in an unmodified **ContractsLibrary linear vesting** instance that streams to the beneficiary over the milestone window.
2. The vesting beneficiary is not a key — it is the **MilestoneVault gate script**. A claim succeeds only when the gate, invoked via withdraw-0, reads an on-chain **milestone registry** and finds the milestone `Approved`.
3. Approvals are M-of-N decisions by named approvers, recorded permanently on-chain with the **blake2b-256 hash of the evidence bundle** they reviewed. Anyone can audit who approved what, when, and on the basis of which evidence.
4. Rejected or abandoned tranches return to the treasury through vesting recovery after `recovery_time`. Approvers can unlock or withhold funds; they can never redirect them.

```
Treasury ──lock tranche──▶ [Vesting UTxO] ──Claim──▶ Beneficiary
                              ▲ beneficiary = Gate script
                              │ withdraw-0
Approvers ──Approve/Reject─▶ [Registry UTxO] ──ref input──▶ [Gate]
Treasury ──Cancel (after recovery)──▶ recovers unclaimed tranches
```

## Why this wins on the judging criteria

- **Technical execution** — spec-driven build (`spec/PROTOCOL.md` mirrors ContractsLibrary spec conventions: state model, invariants, threat model, must-accept conditions). Two new Aiken validators (~470 lines with tests) compose the library's pluggable-credential design exactly as intended; off-chain is a typed MeshJS library + CLI, not scripts glued together.
- **Innovation** — milestone-gated *streaming* grants: vesting's smooth release with grant-committee accountability. The registry is a permanent, evidence-bound public record — a new primitive for Cardano grant infrastructure, directly applicable to Catalyst/Intersect disbursement.
- **Completion** — full lifecycle works end-to-end on a local devnet: create → register → lock → rejected-claim proof → approve → partial claim → full claim → reject → recovery. CLI covers every action; a dashboard renders live grant status.
- **Security** — inherits vesting's audited-pattern guarantees (no over-release, anti-merge, schedule integrity) and adds gate invariants: NFT-pinned registry reads, grant binding, beneficiary-only claims, threshold signatures with duplicate-proof approver lists, minimal-mutation continuations, decide-once irreversibility. 20 Aiken must-accept/must-reject tests pin every invariant.
- **Tools** — built in the cardano-init monorepo layout (on-chain / off-chain / devnet / blueprint / spec, `just test` aggregate), ContractsLibrary vesting used at the *Compose* layer (script beneficiary + authorizer), `contracts-library-aiken` authorization predicate reused on-chain, Yaci DevKit for the devnet loop.

## Repository layout

| Path | What |
|---|---|
| `spec/PROTOCOL.md` | Protocol specification (source of truth) |
| `on-chain/` | Aiken validators + logic + tests; builds `blueprint/plutus.json` |
| `blueprint/` | CIP-57 blueprint (shared contract interface) |
| `off-chain/` | MeshJS library (`planner`, `builders`, `status`), CLI, devnet demo |
| `devnet/` | Yaci DevKit lifecycle; `just test` runs the full demo ephemerally |
| `web/` | Static grant dashboard |
| `docs/` | Architecture notes, security review, demo script |

## Quick start

Prerequisites: Node ≥ 22, [Aiken](https://aiken-lang.org) v1.1.24, [just](https://just.systems), [Yaci DevKit](https://github.com/bloxbean/yaci-devkit) (`npm i -g @bloxbean/yaci-devkit`, needs Java 21).

```bash
just test            # Aiken tests + off-chain tests + devnet lifecycle demo
```

Or step by step:

```bash
just -f on-chain/Justfile test     # 20 Aiken checks
cd off-chain && npm install && npm test
just -f devnet/Justfile dev        # persistent devnet (terminal 1)
just -f off-chain/Justfile demo    # full lifecycle demo (terminal 2)
```

### CLI (devnet, Preview, Preprod, or mainnet via Blockfrost)

```bash
cd off-chain
cp .env.example .env   # fill wallet mnemonics + provider
npm run cli -- plan grant.json
npm run cli -- create grant.json
npm run cli -- approve 0 evidence/milestone-0.pdf
npm run cli -- claim 0
npm run cli -- status
```

## What was built during the hackathon

Everything in this repository: the protocol spec, both Aiken validators and their test suites, the MeshJS library/CLI/demo, the dashboard, and docs. Pre-existing open-source work used (identified per the rules): ContractsLibrary linear vesting + `contracts-library-aiken` (Input Output / alwaystrue), Aiken stdlib, MeshJS, Yaci DevKit, and the cardano-init project layout conventions. No MilestoneVault functionality existed before the hackathon.

## Roadmap

- Settings-governed approver rotation and threshold changes (ContractsLibrary settings composition).
- DAO-effect approvals: let a ContractsLibrary DAO proposal outcome act as the approver set.
- Multi-asset tranches (vesting bundles already support them) and CIP-68 grant receipts.
- Formal verification of the gate/registry specs in the ContractsLibrary style (Lean proofs over §8 must-accept conditions).

## License

Apache-2.0.
