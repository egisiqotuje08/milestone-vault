//// MilestoneVault on-chain types. See `spec/PROTOCOL.md` §3.
////
//// Field order is part of the wire format: the off-chain encoders in
//// `off-chain/src/datum.ts` mirror these definitions exactly.

use aiken/crypto.{VerificationKeyHash}

/// Lifecycle of one milestone. Decisions are irreversible (spec R1):
/// `Pending -> Approved | Rejected`, never back.
pub type MilestoneStatus {
  Pending
  Approved
  Rejected
}

/// One grant milestone and its on-chain decision record.
pub type Milestone {
  /// Position in the registry list; must equal its list index (spec S0).
  index: Int,
  /// blake2b-256 of the milestone title/charter text (32 bytes).
  title_hash: ByteArray,
  /// Tranche size in lovelace. Mirrors the vesting bundle total off-chain.
  amount_lovelace: Int,
  status: MilestoneStatus,
  /// blake2b-256 of the evidence bundle. 32 bytes when `Approved`,
  /// empty otherwise (spec R4).
  evidence_hash: ByteArray,
  /// Validity lower bound (POSIX ms) of the deciding transaction.
  /// 0 while `Pending`.
  decided_at: Int,
}

/// The grant's permanent public record. Held by the registry UTxO under
/// its NFT; read by the gate through a reference input at claim time.
pub type RegistryDatum {
  /// blake2b-256 of the grant charter (32 bytes). Binds gate to registry.
  grant_id: ByteArray,
  /// Grantee key. Must sign every claim (spec G2).
  beneficiary: VerificationKeyHash,
  /// Reviewer keys, strictly ascending, no duplicates (spec S0/R2).
  approvers: List<VerificationKeyHash>,
  /// Distinct approver signatures required to decide a milestone.
  threshold: Int,
  milestones: List<Milestone>,
}

/// Registry mint action. One-shot: the seed UTxO parameter must be spent.
pub type RegistryMintRedeemer {
  MintRegistry
}

/// Registry spend actions. `out_ix` is the continuation output index,
/// the same convention as ContractsLibrary settings (spec §4.2).
pub type RegistryRedeemer {
  Approve { index: Int, evidence_hash: ByteArray, out_ix: Int }
  Reject { index: Int, out_ix: Int }
}

/// Gate withdraw action: authorize a vesting `Claim` for one tranche.
pub type GateRedeemer {
  ClaimMilestone { index: Int }
}
