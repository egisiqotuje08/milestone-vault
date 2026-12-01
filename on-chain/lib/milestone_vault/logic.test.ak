//// MilestoneVault logic tests: must-accept and must-reject cases mirroring
//// `spec/PROTOCOL.md` §8. Fixture style follows ContractsLibrary tests.

use aiken/interval
use cardano/address.{Script, from_script, from_verification_key}
use cardano/assets
use cardano/certificate.{
  AlwaysAbstain, DelegateCredential, DelegateVote, RegisterAndDelegateCredential,
}
use cardano/transaction.{
  InlineDatum, Input, NoDatum, Output, OutputReference, Transaction, placeholder,
}
use milestone_vault/logic.{
  datum_sane, validate_decision, validate_gate, validate_mint, validate_publish,
}
use milestone_vault/types.{
  Approve, Approved, ClaimMilestone, Milestone, Pending, RegistryDatum, Reject,
  Rejected,
}

// ----------------------------------------------------------------- fixtures

const policy = #"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"

const token = "milestone-registry"

const vesting_hash = #"22de5b9b3db7c2e9f7cef943d5c8a6e667193114328c9676276a8bb1"

const grant_id =
  #"cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc"

const title0 =
  #"dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd"

const title1 =
  #"eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee"

const evidence =
  #"ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff"

const beneficiary = #"11111111111111111111111111111111111111111111111111111111"

const approver_a = #"22222222222222222222222222222222222222222222222222222222"

const approver_b = #"33333333333333333333333333333333333333333333333333333333"

const approver_c = #"44444444444444444444444444444444444444444444444444444444"

const stranger = #"55555555555555555555555555555555555555555555555555555555"

const tx_id =
  #"0000000000000000000000000000000000000000000000000000000000000000"

const now = 1_700_000_000_000

fn milestone0() -> Milestone {
  Milestone {
    index: 0,
    title_hash: title0,
    amount_lovelace: 40_000_000,
    status: Pending,
    evidence_hash: #"",
    decided_at: 0,
  }
}

fn milestone1() -> Milestone {
  Milestone {
    index: 1,
    title_hash: title1,
    amount_lovelace: 60_000_000,
    status: Pending,
    evidence_hash: #"",
    decided_at: 0,
  }
}

fn datum() -> RegistryDatum {
  RegistryDatum {
    grant_id,
    beneficiary,
    approvers: [approver_a, approver_b, approver_c],
    threshold: 2,
    milestones: [milestone0(), milestone1()],
  }
}

fn approved_datum() -> RegistryDatum {
  RegistryDatum {
    ..datum(),
    milestones: [
      Milestone {
        ..milestone0(),
        status: Approved,
        evidence_hash: evidence,
        decided_at: now,
      },
      milestone1(),
    ],
  }
}

fn seed_ref() -> OutputReference {
  OutputReference { transaction_id: tx_id, output_index: 0 }
}

fn registry_value() -> assets.Assets {
  assets.from_lovelace(2_000_000) |> assets.add(policy, token, 1)
}

fn registry_out(d: RegistryDatum) -> Output {
  Output {
    address: from_script(policy),
    value: registry_value(),
    datum: InlineDatum(d),
    reference_script: None,
  }
}

fn registry_in(d: RegistryDatum) -> Input {
  Input { output_reference: seed_ref(), output: registry_out(d) }
}

fn seed_in() -> Input {
  Input {
    output_reference: seed_ref(),
    output: Output {
      address: from_verification_key(beneficiary),
      value: assets.from_lovelace(5_000_000),
      datum: NoDatum,
      reference_script: None,
    },
  }
}

fn vesting_in() -> Input {
  Input {
    output_reference: OutputReference { transaction_id: tx_id, output_index: 7 },
    output: Output {
      address: from_script(vesting_hash),
      value: assets.from_lovelace(40_000_000),
      datum: NoDatum,
      reference_script: None,
    },
  }
}

fn decision_tx(
  input_datum: RegistryDatum,
  cont_datum: RegistryDatum,
  signers: List<ByteArray>,
) -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [registry_in(input_datum)],
    outputs: [registry_out(cont_datum)],
    validity_range: interval.between(now, now + 600_000),
    extra_signatories: signers,
  }
}

fn gate_tx(
  registry: RegistryDatum,
  signers: List<ByteArray>,
  with_vesting_input: Bool,
  withdrawal_amount: Int,
) -> Transaction {
  Transaction {
    ..placeholder,
    inputs: if with_vesting_input {
      [vesting_in()]
    } else {
      [seed_in()]
    },
    reference_inputs: [registry_in(registry)],
    validity_range: interval.between(now, now + 600_000),
    extra_signatories: signers,
    withdrawals: [Pair(Script(policy), withdrawal_amount)],
  }
}

// --------------------------------------------------------------------- mint

test mint_accepts_sane_registry() {
  let tx = Transaction {
    ..placeholder,
    inputs: [seed_in()],
    outputs: [registry_out(datum())],
    mint: assets.from_asset(policy, token, 1),
  }
  validate_mint(seed_ref(), token, policy, tx)
}

test mint_rejects_missing_seed() fail {
  let tx = Transaction {
    ..placeholder,
    inputs: [vesting_in()],
    outputs: [registry_out(datum())],
    mint: assets.from_asset(policy, token, 1),
  }
  validate_mint(seed_ref(), token, policy, tx)
}

test mint_rejects_insane_threshold() fail {
  let bad = RegistryDatum { ..datum(), threshold: 4 }
  let tx = Transaction {
    ..placeholder,
    inputs: [seed_in()],
    outputs: [registry_out(bad)],
    mint: assets.from_asset(policy, token, 1),
  }
  validate_mint(seed_ref(), token, policy, tx)
}

test mint_rejects_duplicate_approvers() fail {
  let bad = RegistryDatum {
    ..datum(),
    approvers: [approver_a, approver_a, approver_b],
  }
  let tx = Transaction {
    ..placeholder,
    inputs: [seed_in()],
    outputs: [registry_out(bad)],
    mint: assets.from_asset(policy, token, 1),
  }
  validate_mint(seed_ref(), token, policy, tx)
}

// ---------------------------------------------------------------- decisions

test approve_accepts_threshold_signatures() {
  let tx = decision_tx(datum(), approved_datum(), [approver_a, approver_b])
  validate_decision(
    datum(),
    Approve { index: 0, evidence_hash: evidence, out_ix: 0 },
    seed_ref(),
    tx,
  )
}

test approve_rejects_below_threshold() fail {
  let tx = decision_tx(datum(), approved_datum(), [approver_a, stranger])
  validate_decision(
    datum(),
    Approve { index: 0, evidence_hash: evidence, out_ix: 0 },
    seed_ref(),
    tx,
  )
}

test approve_rejects_short_evidence_hash() fail {
  let tx = decision_tx(datum(), approved_datum(), [approver_a, approver_b])
  validate_decision(
    datum(),
    Approve { index: 0, evidence_hash: #"abcd", out_ix: 0 },
    seed_ref(),
    tx,
  )
}

test approve_rejects_tampered_continuation() fail {
  // Continuation also rewrites milestone 1's amount: minimal mutation fails.
  let tampered = RegistryDatum {
    ..approved_datum(),
    milestones: [
      Milestone {
        ..milestone0(),
        status: Approved,
        evidence_hash: evidence,
        decided_at: now,
      },
      Milestone { ..milestone1(), amount_lovelace: 1 },
    ],
  }
  let tx = decision_tx(datum(), tampered, [approver_a, approver_b])
  validate_decision(
    datum(),
    Approve { index: 0, evidence_hash: evidence, out_ix: 0 },
    seed_ref(),
    tx,
  )
}

test decide_rejects_already_decided() fail {
  let tx = decision_tx(
    approved_datum(),
    approved_datum(),
    [approver_a, approver_c],
  )
  validate_decision(
    approved_datum(),
    Approve { index: 0, evidence_hash: evidence, out_ix: 0 },
    seed_ref(),
    tx,
  )
}

test reject_accepts_threshold_signatures() {
  let rejected = RegistryDatum {
    ..datum(),
    milestones: [
      Milestone { ..milestone0(), status: Rejected, decided_at: now },
      milestone1(),
    ],
  }
  let tx = decision_tx(datum(), rejected, [approver_b, approver_c])
  validate_decision(datum(), Reject { index: 0, out_ix: 0 }, seed_ref(), tx)
}

// --------------------------------------------------------------------- gate

test gate_accepts_approved_milestone_claim() {
  let tx = gate_tx(approved_datum(), [beneficiary], True, 0)
  validate_gate(
    policy,
    token,
    grant_id,
    vesting_hash,
    ClaimMilestone { index: 0 },
    Script(policy),
    tx,
  )
}

test gate_rejects_pending_milestone() fail {
  let tx = gate_tx(datum(), [beneficiary], True, 0)
  validate_gate(
    policy,
    token,
    grant_id,
    vesting_hash,
    ClaimMilestone { index: 0 },
    Script(policy),
    tx,
  )
}

test gate_rejects_unsigned_beneficiary() fail {
  let tx = gate_tx(approved_datum(), [stranger], True, 0)
  validate_gate(
    policy,
    token,
    grant_id,
    vesting_hash,
    ClaimMilestone { index: 0 },
    Script(policy),
    tx,
  )
}

test gate_rejects_without_vesting_input() fail {
  let tx = gate_tx(approved_datum(), [beneficiary], False, 0)
  validate_gate(
    policy,
    token,
    grant_id,
    vesting_hash,
    ClaimMilestone { index: 0 },
    Script(policy),
    tx,
  )
}

test gate_rejects_nonzero_withdrawal() fail {
  let tx = gate_tx(approved_datum(), [beneficiary], True, 5)
  validate_gate(
    policy,
    token,
    grant_id,
    vesting_hash,
    ClaimMilestone { index: 0 },
    Script(policy),
    tx,
  )
}

test gate_rejects_wrong_grant() fail {
  let tx = gate_tx(approved_datum(), [beneficiary], True, 0)
  validate_gate(
    policy,
    token,
    title0,
    vesting_hash,
    ClaimMilestone { index: 0 },
    Script(policy),
    tx,
  )
}

// -------------------------------------------------------------------- sanity

test sane_datum_passes() {
  datum_sane(datum()) && datum_sane(approved_datum())
}

test insane_zero_amount_fails() {
  !datum_sane(
    RegistryDatum {
      ..datum(),
      milestones: [
        Milestone { ..milestone0(), amount_lovelace: 0 },
        milestone1(),
      ],
    },
  )
}

// ------------------------------------------------------------------ publish

test publish_allows_register_and_delegate() {
  validate_publish(
    RegisterAndDelegateCredential {
      credential: Script(policy),
      delegate: DelegateVote { delegate_representative: AlwaysAbstain },
      deposit: 2_000_000,
    },
  )
}

test publish_rejects_plain_delegation() {
  !validate_publish(
    DelegateCredential {
      credential: Script(policy),
      delegate: DelegateVote { delegate_representative: AlwaysAbstain },
    },
  )
}
