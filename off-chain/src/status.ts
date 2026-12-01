/**
 * Grant status computation: per-tranche vested/claimable amounts at a
 * given time, using the same schedule math as the on-chain vesting
 * validator (`vestedQuantity` from ContractsLibrary). Pure functions —
 * the dashboard and CLI both render from this shape.
 */

import { vestedQuantity } from "@contracts-library/meshjs";
import type { GrantPlan, RegistryDatum } from "./types.js";

export interface TrancheStatus {
  index: number;
  status: "Pending" | "Approved" | "Rejected";
  totalLovelace: bigint;
  /** Amount vested by `now` on the linear schedule. */
  vestedLovelace: bigint;
  /** Lovelace still locked in the tranche UTxO (chain state). */
  remainingLovelace: bigint;
  /**
   * Amount the beneficiary can claim right now: vested minus already
   * claimed, and only for approved milestones. 0 otherwise.
   */
  claimableLovelace: bigint;
  startTime: number;
  endTime: number;
  recoveryTime: number;
  evidenceHash: string;
  decidedAt: number;
}

export interface GrantStatus {
  grantId: string;
  beneficiary: string;
  threshold: number;
  approverCount: number;
  totalLovelace: bigint;
  claimableLovelace: bigint;
  tranches: TrancheStatus[];
}

export function grantStatus(
  plan: GrantPlan,
  currentDatum: RegistryDatum,
  remainingByTranche: Map<number, bigint>,
  now: number,
): GrantStatus {
  const tranches = plan.tranches.map((tranche) => {
    const milestone = currentDatum.milestones[tranche.milestone.index] ?? tranche.milestone;
    const total = tranche.milestone.amountLovelace;
    const vested = vestedQuantity(total, tranche.startTime, tranche.endTime, now);
    const remaining = remainingByTranche.get(tranche.milestone.index) ?? total;
    const alreadyClaimed = total > remaining ? total - remaining : 0n;
    const claimable =
      milestone.status === "Approved" && vested > alreadyClaimed ? vested - alreadyClaimed : 0n;
    return {
      index: tranche.milestone.index,
      status: milestone.status,
      totalLovelace: total,
      vestedLovelace: vested,
      remainingLovelace: remaining,
      claimableLovelace: claimable,
      startTime: tranche.startTime,
      endTime: tranche.endTime,
      recoveryTime: tranche.recoveryTime,
      evidenceHash: milestone.evidenceHash,
      decidedAt: milestone.decidedAt,
    };
  });
  return {
    grantId: currentDatum.grantId,
    beneficiary: currentDatum.beneficiary,
    threshold: currentDatum.threshold,
    approverCount: currentDatum.approvers.length,
    totalLovelace: plan.totalLovelace,
    claimableLovelace: tranches.reduce((s, t) => s + t.claimableLovelace, 0n),
    tranches,
  };
}
