/**
 * CBOR Data encoders mirroring `on-chain/lib/milestone_vault/types.ak`.
 * Field order and constructor indexes are the wire format; the Aiken
 * tests and these encoders must agree (see datum.test.ts round-trips).
 */

import { type Data, mConStr0, mConStr1, mConStr2 } from "@meshsdk/core";
import { blake2b } from "@noble/hashes/blake2b";
import type { Milestone, RegistryDatum, TxInputRef } from "./types.js";

/** blake2b-256 of UTF-8 text, lowercase hex. */
export function hashText(text: string): string {
  return Buffer.from(blake2b(new TextEncoder().encode(text), { dkLen: 32 })).toString("hex");
}

/** blake2b-256 of raw bytes, lowercase hex (evidence bundles). */
export function hashBytes(bytes: Uint8Array): string {
  return Buffer.from(blake2b(bytes, { dkLen: 32 })).toString("hex");
}

export function milestoneStatusToData(status: Milestone["status"]): Data {
  switch (status) {
    case "Pending":
      return mConStr0([]);
    case "Approved":
      return mConStr1([]);
    case "Rejected":
      return mConStr2([]);
  }
}

export function milestoneToData(m: Milestone): Data {
  return mConStr0([
    m.index,
    m.titleHash,
    m.amountLovelace,
    milestoneStatusToData(m.status),
    m.evidenceHash,
    m.decidedAt,
  ]);
}

export function registryDatumToData(d: RegistryDatum): Data {
  return mConStr0([
    d.grantId,
    d.beneficiary,
    d.approvers,
    d.threshold,
    d.milestones.map(milestoneToData),
  ]);
}

/** Registry mint redeemer: `MintRegistry` = Constr 0 []. */
export function mintRegistryRedeemer(): Data {
  return mConStr0([]);
}

/** Registry spend redeemer: `Approve { index, evidence_hash, out_ix }`. */
export function approveRedeemer(index: number, evidenceHash: string, outIx: number): Data {
  return mConStr0([index, evidenceHash, outIx]);
}

/** Registry spend redeemer: `Reject { index, out_ix }`. */
export function rejectRedeemer(index: number, outIx: number): Data {
  return mConStr1([index, outIx]);
}

/** Gate withdraw redeemer: `ClaimMilestone { index }`. */
export function claimMilestoneRedeemer(index: number): Data {
  return mConStr0([index]);
}

/** OutputReference as Plutus Data: Constr 0 [tx_id, index]. */
export function outputReferenceToData(ref: TxInputRef): Data {
  return mConStr0([ref.txHash, ref.outputIndex]);
}

/** Registry NFT asset name (hex of the UTF-8 name used on-chain). */
export const REGISTRY_TOKEN_NAME = Buffer.from("milestone-registry", "utf8").toString("hex");
