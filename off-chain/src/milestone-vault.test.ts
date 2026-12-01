import { describe, expect, it } from "vitest";
import { parseRegistryDatum } from "./chain.js";
import { hashText, registryDatumToData } from "./datum.js";
import { planGrant, trancheVestingDatum } from "./planner.js";
import { deriveGrantScripts } from "./scripts.js";
import { grantStatus } from "./status.js";
import type { GrantInput } from "./types.js";

const BEN = "11".repeat(28);
const A = "22".repeat(28);
const B = "33".repeat(28);
const C = "44".repeat(28);
const TREASURY = "55".repeat(28);

function sampleInput(): GrantInput {
  return {
    charter: "Test grant charter",
    beneficiary: BEN,
    approvers: [C, A, B], // unsorted on purpose: planner sorts
    threshold: 2,
    milestones: [
      { title: "Prototype", amountLovelace: 40_000_000n, startTime: 1_000, endTime: 61_000 },
      { title: "Release", amountLovelace: 60_000_000n, startTime: 31_000, endTime: 151_000 },
    ],
    recoveryGraceMs: 90_000,
  };
}

describe("planGrant", () => {
  it("derives a sane registry datum and tranches", () => {
    const plan = planGrant(sampleInput());
    expect(plan.registryDatum.grantId).toBe(hashText("Test grant charter"));
    expect(plan.registryDatum.approvers).toEqual([A, B, C]);
    expect(plan.registryDatum.milestones).toHaveLength(2);
    expect(plan.registryDatum.milestones[0].titleHash).toBe(hashText("Prototype"));
    expect(plan.registryDatum.milestones[0].status).toBe("Pending");
    expect(plan.tranches[0].recoveryTime).toBe(151_000);
    expect(plan.totalLovelace).toBe(100_000_000n);
  });

  it("rejects duplicate approvers", () => {
    const input = sampleInput();
    input.approvers = [A, A, B];
    expect(() => planGrant(input)).toThrow(/distinct/);
  });

  it("rejects out-of-range threshold", () => {
    const input = sampleInput();
    input.threshold = 4;
    expect(() => planGrant(input)).toThrow(/threshold/);
  });

  it("rejects non-positive amounts and bad windows", () => {
    const bad1 = sampleInput();
    bad1.milestones[0].amountLovelace = 0n;
    expect(() => planGrant(bad1)).toThrow(/positive/);
    const bad2 = sampleInput();
    bad2.milestones[1].endTime = bad2.milestones[1].startTime;
    expect(() => planGrant(bad2)).toThrow(/startTime < endTime/);
  });
});

describe("trancheVestingDatum", () => {
  it("names the gate as script beneficiary and treasury as locker", () => {
    const plan = planGrant(sampleInput());
    const gateHash = "66".repeat(28);
    const datum = trancheVestingDatum(plan, 1, gateHash, TREASURY);
    expect(datum.beneficiary).toEqual({ kind: "script", hash: gateHash });
    expect(datum.locker).toEqual({ kind: "key", hash: TREASURY });
    expect(datum.vesting).toEqual([{ policyId: "", assetName: "", total: 60_000_000n }]);
    expect(datum.startTime).toBe(31_000);
    expect(datum.recoveryTime).toBe(241_000);
  });
});

describe("deriveGrantScripts", () => {
  it("is deterministic and binds the gate to the grant", () => {
    const seed = { txHash: "00".repeat(32), outputIndex: 0 };
    const s1 = deriveGrantScripts(seed, hashText("grant one"));
    const s2 = deriveGrantScripts(seed, hashText("grant one"));
    const s3 = deriveGrantScripts(seed, hashText("grant two"));
    expect(s1.registryPolicy).toBe(s2.registryPolicy);
    expect(s1.gateHash).toBe(s2.gateHash);
    expect(s3.gateHash).not.toBe(s1.gateHash);
    expect(s1.vestingHash).toBe("22de5b9b3db7c2e9f7cef943d5c8a6e667193114328c9676276a8bb1");
  });
});

describe("registry datum codec", () => {
  it("round-trips through Plutus Data", () => {
    const plan = planGrant(sampleInput());
    const parsed = parseRegistryDatum(registryDatumToData(plan.registryDatum));
    expect(parsed).toEqual(plan.registryDatum);
  });
});

describe("grantStatus", () => {
  it("computes vested and claimable amounts with the on-chain schedule", () => {
    const plan = planGrant(sampleInput());
    const approved = {
      ...plan.registryDatum,
      milestones: plan.registryDatum.milestones.map((m, i) =>
        i === 0
          ? { ...m, status: "Approved" as const, evidenceHash: "ff".repeat(32), decidedAt: 2_000 }
          : m,
      ),
    };
    // now = 31_000: tranche 0 half vested (30s of 60s), nothing claimed yet.
    const status = grantStatus(plan, approved, new Map(), 31_000);
    expect(status.tranches[0].vestedLovelace).toBe(20_000_000n);
    expect(status.tranches[0].claimableLovelace).toBe(20_000_000n);
    // tranche 1 pending: vested 0 at its start, claimable 0 regardless.
    expect(status.tranches[1].claimableLovelace).toBe(0n);
    // after a 20 ADA partial claim (remaining 20 ADA), claimable drops to 0.
    const after = grantStatus(plan, approved, new Map([[0, 20_000_000n]]), 31_000);
    expect(after.tranches[0].claimableLovelace).toBe(0n);
  });
});
