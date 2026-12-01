/**
 * MilestoneVault off-chain types. Mirrors `on-chain/lib/milestone_vault/types.ak`
 * and `spec/PROTOCOL.md` §3. All hashes are lowercase hex; times are POSIX
 * milliseconds.
 */

export type MilestoneStatus = "Pending" | "Approved" | "Rejected";

export interface Milestone {
  index: number;
  /** blake2b-256 of the milestone title/charter text (64 hex chars). */
  titleHash: string;
  amountLovelace: bigint;
  status: MilestoneStatus;
  /** blake2b-256 of the evidence bundle; "" unless Approved. */
  evidenceHash: string;
  /** POSIX ms lower bound of the deciding tx; 0 while Pending. */
  decidedAt: number;
}

export interface RegistryDatum {
  /** blake2b-256 of the grant charter (64 hex chars). */
  grantId: string;
  /** Beneficiary verification key hash (56 hex chars). */
  beneficiary: string;
  /** Approver key hashes, strictly ascending (enforced on-chain). */
  approvers: string[];
  threshold: number;
  milestones: Milestone[];
}

/** One milestone as supplied by the grant author. */
export interface MilestoneInput {
  title: string;
  amountLovelace: bigint;
  /** Streaming window start, POSIX ms. */
  startTime: number;
  /** Streaming window end, POSIX ms (must be > startTime). */
  endTime: number;
}

/** A complete grant definition, as supplied by the treasury. */
export interface GrantInput {
  /** Human-readable charter text; hashed into `grantId`. */
  charter: string;
  beneficiary: string;
  approvers: string[];
  threshold: number;
  milestones: MilestoneInput[];
  /** Grace after each tranche end before treasury recovery, ms. Default 30d. */
  recoveryGraceMs?: number;
}

/** One tranche: its milestone plus the vesting terms that lock it. */
export interface TranchePlan {
  milestone: Milestone;
  startTime: number;
  endTime: number;
  recoveryTime: number;
}

/** The full deterministic plan derived from a GrantInput. */
export interface GrantPlan {
  registryDatum: RegistryDatum;
  tranches: TranchePlan[];
  totalLovelace: bigint;
}

/** Transaction input reference (seed UTxO for the registry mint). */
export interface TxInputRef {
  txHash: string;
  outputIndex: number;
}
