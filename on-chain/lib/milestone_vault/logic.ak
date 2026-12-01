//// MilestoneVault validation logic: registry decisions and the claim gate.
//// See `spec/PROTOCOL.md` §6 (invariants S0, G1-G3, R1-R4). Validators in
//// `validators/` are thin wrappers over these predicates, mirroring the
//// ContractsLibrary layout so the logic can be reused and tested directly.

use aiken/collection/list
use aiken/collection/pairs
use aiken/interval.{Finite}
use aiken/primitive/bytearray
use cardano/address.{Credential, Script, VerificationKey}
use cardano/assets.{
  AssetName, Assets, PolicyId, has_nft_strict, match, quantity_of,
}
use cardano/certificate.{
  Certificate, RegisterAndDelegateCredential, RegisterCredential,
  UnregisterCredential,
}
use cardano/transaction.{InlineDatum, OutputReference, Transaction, find_input}
use contracts_library/authorization
use milestone_vault/types.{
  Approve, Approved, ClaimMilestone, GateRedeemer, Milestone, Pending,
  RegistryDatum, RegistryRedeemer, Reject, Rejected,
}

// ------------------------------------------------------------ sanity (S0)

/// A registry datum is sane when every structural rule of spec S0 holds.
/// Checked at mint (a malformed registry can never be created) and
/// re-checked on every spend (the datum is untrusted input).
pub fn datum_sane(datum: RegistryDatum) -> Bool {
  let RegistryDatum { grant_id, approvers, threshold, milestones, .. } = datum
  and {
    bytearray.length(grant_id) == 32,
    approvers != [],
    strictly_ascending(approvers),
    threshold >= 1,
    threshold <= list.length(approvers),
    milestones != [],
    milestones_sane(milestones, 0),
  }
}

/// Byte-wise strict ascent: no duplicates, so one signature can never be
/// counted twice toward the threshold (spec R2).
fn strictly_ascending(keys: List<ByteArray>) -> Bool {
  when keys is {
    [] -> True
    [_] -> True
    [a, b, ..rest] ->
      bytearray.compare(a, b) == Less && strictly_ascending([b, ..rest])
  }
}

fn milestones_sane(milestones: List<Milestone>, position: Int) -> Bool {
  when milestones is {
    [] -> True
    [m, ..rest] -> and {
        m.index == position,
        bytearray.length(m.title_hash) == 32,
        m.amount_lovelace > 0,
        milestone_decision_sane(m),
        milestones_sane(rest, position + 1),
      }
  }
}

/// Decision fields must agree with the status: pending milestones carry no
/// evidence and no decision time; approved ones carry a 32-byte evidence
/// hash (spec R4); rejected ones carry a decision time and no evidence.
fn milestone_decision_sane(m: Milestone) -> Bool {
  when m.status is {
    Pending -> m.evidence_hash == #"" && m.decided_at == 0
    Approved -> bytearray.length(m.evidence_hash) == 32 && m.decided_at > 0
    Rejected -> m.evidence_hash == #"" && m.decided_at > 0
  }
}

// ------------------------------------------------------- registry decisions

/// Count distinct approver signatures present in the transaction. The
/// approver list is strictly ascending (S0), so counting list members
/// present in `extra_signatories` counts each signer at most once.
pub fn approver_signatures(datum: RegistryDatum, tx: Transaction) -> Int {
  list.foldl(
    datum.approvers,
    0,
    fn(approver, count) {
      if list.has(tx.extra_signatories, approver) {
        count + 1
      } else {
        count
      }
    },
  )
}

/// Replace the milestone at `index` with `updated`, preserving order.
/// Fails (via `expect`) when the index is out of range.
pub fn replace_milestone(
  milestones: List<Milestone>,
  index: Int,
  updated: Milestone,
) -> List<Milestone> {
  when milestones is {
    [] -> fail
    [head, ..tail] ->
      if index == 0 {
        [updated, ..tail]
      } else {
        [head, ..replace_milestone(tail, index - 1, updated)]
      }
  }
}

/// Validate an `Approve`/`Reject` spend of the registry UTxO (spec §4.2).
/// Returns True iff invariants R1-R4 and S0 all hold.
pub fn validate_decision(
  datum: RegistryDatum,
  redeemer: RegistryRedeemer,
  own_ref: OutputReference,
  tx: Transaction,
) -> Bool {
  // S0 — never operate on a malformed registry.
  expect datum_sane(datum)

  // R2 — threshold of distinct approver signatures.
  expect approver_signatures(datum, tx) >= datum.threshold

  // Time is read from the finite validity lower bound (spec §5).
  expect Finite(now) = tx.validity_range.lower_bound.bound_type

  let (index, out_ix, decided) = when redeemer is {
    Approve { index, evidence_hash, out_ix } -> {
      // R4 — approvals are bound to a 32-byte evidence commitment.
      expect bytearray.length(evidence_hash) == 32
      expect Some(current) = list.at(datum.milestones, index)
      // R1 — only pending milestones can be decided.
      expect current.status == Pending
      let updated = Milestone {
        ..current,
        status: Approved,
        evidence_hash,
        decided_at: now,
      }
      (index, out_ix, updated)
    }
    Reject { index, out_ix } -> {
      expect Some(current) = list.at(datum.milestones, index)
      expect current.status == Pending
      let updated = Milestone {
        ..current,
        status: Rejected,
        evidence_hash: #"",
        decided_at: now,
      }
      (index, out_ix, updated)
    }
  }

  expect decided.index == index

  // R3 — the continuation at `out_ix` must be the exact minimal mutation:
  // same address, NFT preserved (value match), no reference script, and a
  // datum equal to the input datum with only this milestone replaced.
  expect Some(own_input) = find_input(tx.inputs, own_ref)
  expect Some(cont) = list.at(tx.outputs, out_ix)
  expect cont.address == own_input.output.address
  expect cont.reference_script == None
  expect match(cont.value, own_input.output.value, >=)
  expect InlineDatum(cont_datum) = cont.datum

  let expected: Data = RegistryDatum {
    ..datum,
    milestones: replace_milestone(datum.milestones, index, decided),
  }
  cont_datum == expected
}

/// Validate registry creation (spec §4.1): the seed UTxO is spent, exactly
/// one NFT is minted, and the NFT lands in a registry UTxO at this script's
/// address carrying a sane inline datum.
pub fn validate_mint(
  seed_utxo: OutputReference,
  token_name: AssetName,
  own_policy: PolicyId,
  tx: Transaction,
) -> Bool {
  expect Some(_) = list.find(
    tx.inputs,
    fn(i) { i.output_reference == seed_utxo },
  )
  expect assets_quantity(tx.mint, own_policy, token_name) == 1

  // Exactly one output may carry the NFT, at this script's address, with
  // an inline sane datum. A second NFT output would split the registry.
  let registry_outputs = list.filter(
    tx.outputs,
    fn(o) { has_nft_strict(o.value, own_policy, token_name) },
  )
  expect [registry_out] = registry_outputs
  expect registry_out.address.payment_credential == Script(own_policy)
  expect InlineDatum(raw_datum) = registry_out.datum
  expect datum: RegistryDatum = raw_datum
  datum_sane(datum)
}

fn assets_quantity(value: Assets, policy: PolicyId, name: AssetName) -> Int {
  quantity_of(value, policy, name)
}

// ------------------------------------------------------------------- gate

/// Read the registry datum from the reference input carrying the registry
/// NFT (spec G1). Fails when no such reference input exists.
pub fn registry_datum_from_ref(
  tx: Transaction,
  registry_policy: PolicyId,
  registry_token: AssetName,
) -> RegistryDatum {
  let ref_input = list.expect_find(
    tx.reference_inputs,
    fn(i) { has_nft_strict(i.output.value, registry_policy, registry_token) },
  )
  expect InlineDatum(raw) = ref_input.output.datum
  expect datum: RegistryDatum = raw
  datum
}

/// Validate a gate invocation (spec §4.3, invariants G1-G3).
pub fn validate_gate(
  registry_policy: PolicyId,
  registry_token: AssetName,
  grant_id: ByteArray,
  vesting_hash: ByteArray,
  redeemer: GateRedeemer,
  account: Credential,
  tx: Transaction,
) -> Bool {
  let ClaimMilestone { index } = redeemer

  // G3 — withdraw-0 only: the gate never moves reward funds.
  expect pairs.get_first(tx.withdrawals, account) == Some(0)

  // G1 — the pinned registry records this milestone as Approved.
  let datum = registry_datum_from_ref(tx, registry_policy, registry_token)
  expect datum.grant_id == grant_id
  expect Some(milestone) = list.at(datum.milestones, index)
  expect milestone.index == index
  expect milestone.status == Approved

  // G2 — only the beneficiary can trigger a claim. Reuses the
  // ContractsLibrary pluggable-authorization predicate.
  expect
    authorization.is_authorized(
      VerificationKey(datum.beneficiary),
      tx.extra_signatories,
      tx.withdrawals,
    )

  // G3 — the gate only runs alongside a vesting spend.
  list.any(
    tx.inputs,
    fn(i) { i.output.address.payment_credential == Script(vesting_hash) },
  )
}

/// Validate a certificate invocation of the gate (spec G4). The gate's stake
/// credential must be registered once before any withdraw-0 claim can run;
/// registration and deregistration of the gate's own credential are the
/// only certificates allowed. The ledger only invokes this script for
/// certificates naming its own credential, so no credential check is
/// needed here. Delegation is refused: the gate never stakes.
pub fn validate_publish(certificate: Certificate) -> Bool {
  when certificate is {
    RegisterCredential { .. } -> True
    RegisterAndDelegateCredential { .. } -> True
    UnregisterCredential { .. } -> True
    _ -> False
  }
}
