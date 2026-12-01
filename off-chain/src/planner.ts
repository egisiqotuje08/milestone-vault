/**
 * Grant planner: turn a human grant definition into the exact on-chain
 * terms (registry datum + per-tranche vesting schedules). Pure and
 * deterministic; validates everything the on-chain S0 sanity check and
 * the vesting lock builders would reject, so malformed grants fail here
 * with readable errors instead of on-chain.
 */

import type { VestingDatum } from "@contracts-library/meshjs";
import { hashText } from "./datum.js";
import type { GrantInput, GrantPlan } from "./types.js";

const HEX56 = /^[0-9a-f]{56}$/;
const DEFAULT_GRACE_MS = 30 * 24 * 60 * 60 * 1000;

function assertKeyHash(hash: string, role: string): void {
  if (!HEX56.test(hash.toLowerCase())) {
    throw new Error(`${role} must be a 28-byte verification key hash (56 hex chars), got: ${hash}`);
  }
}

export function planGrant(input: GrantInput): GrantPlan {
  assertKeyHash(input.beneficiary, "beneficiary");
  if (input.approvers.length === 0) throw new Error("At least one approver is required");
  for (const a of input.approvers) assertKeyHash(a, "approver");

  const approvers = input.approvers.map((a) => a.toLowerCase());
  const sorted = [...approvers].sort();
  if (new Set(sorted).size !== sorted.length) {
    throw new Error("Approvers must be distinct (duplicates would double-count signatures)");
  }
  if (!Number.isInteger(input.threshold) || input.threshold < 1 || input.threshold > approvers.length) {
    throw new Error(`threshold must be an integer in [1, ${approvers.length}], got ${input.threshold}`);
  }
  if (input.milestones.length === 0) throw new Error("At least one milestone is required");

  const grace = input.recoveryGraceMs ?? DEFAULT_GRACE_MS;
  if (grace <= 0) throw new Error("recoveryGraceMs must be positive");

  const milestones = input.milestones.map((m, index) => {
    if (m.amountLovelace <= 0n) {
      throw new Error(`Milestone ${index} ("${m.title}") amount must be positive`);
    }
    if (!(m.startTime < m.endTime)) {
      throw new Error(`Milestone ${index} ("${m.title}") requires startTime < endTime`);
    }
    return {
      index,
      titleHash: hashText(m.title),
      amountLovelace: m.amountLovelace,
      status: "Pending" as const,
      evidenceHash: "",
      decidedAt: 0,
    };
  });

  return {
    registryDatum: {
      grantId: hashText(input.charter),
      beneficiary: input.beneficiary.toLowerCase(),
      approvers: sorted,
      threshold: input.threshold,
      milestones,
    },
    tranches: input.milestones.map((m, index) => ({
      milestone: milestones[index],
      startTime: m.startTime,
      endTime: m.endTime,
      recoveryTime: m.endTime + grace,
    })),
    totalLovelace: milestones.reduce((sum, m) => sum + m.amountLovelace, 0n),
  };
}

/**
 * The ContractsLibrary vesting datum locking one tranche. The beneficiary
 * is the gate script credential: claims stream on the vesting schedule
 * but only after the milestone is approved (spec §3.2).
 */
export function trancheVestingDatum(
  plan: GrantPlan,
  trancheIndex: number,
  gateHash: string,
  treasuryKeyHash: string,
): VestingDatum {
  const tranche = plan.tranches[trancheIndex];
  if (!tranche) throw new Error(`No tranche at index ${trancheIndex}`);
  assertKeyHash(treasuryKeyHash, "treasury locker");
  return {
    beneficiary: { kind: "script", hash: gateHash },
    locker: { kind: "key", hash: treasuryKeyHash.toLowerCase() },
    vesting: [{ policyId: "", assetName: "", total: tranche.milestone.amountLovelace }],
    startTime: tranche.startTime,
    endTime: tranche.endTime,
    recoveryTime: tranche.recoveryTime,
  };
}
