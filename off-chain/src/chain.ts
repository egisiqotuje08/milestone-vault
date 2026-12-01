/**
 * Chain-state helpers: locate the registry and tranche UTxOs on-chain and
 * decode the registry datum. Used by the CLI and the devnet demo.
 */

import { type Data, deserializeDatum, type UTxO } from "@meshsdk/core";
import { vestingDatumToData, vestingScriptAddress } from "@contracts-library/meshjs";
import { hashBytes } from "./datum.js";
import { trancheVestingDatum } from "./planner.js";
import { registryAddress, type GrantScripts } from "./scripts.js";
import type { GrantPlan, Milestone, RegistryDatum } from "./types.js";

export interface Fetcher {
  fetchAddressUTxOs(address: string): Promise<UTxO[]>;
}

function asConstr(data: Data): { alternative: number; fields: Data[] } {
  if (typeof data === "object" && data !== null && "alternative" in data && "fields" in data) {
    return data as { alternative: number; fields: Data[] };
  }
  throw new Error(`Expected Plutus constructor Data, got: ${JSON.stringify(data)}`);
}

function asBytes(data: Data): string {
  if (typeof data !== "string") throw new Error(`Expected bytes Data, got: ${JSON.stringify(data)}`);
  return data.toLowerCase();
}

function asInt(data: Data): number {
  if (typeof data === "number") return data;
  if (typeof data === "bigint") return Number(data);
  throw new Error(`Expected int Data, got: ${JSON.stringify(data)}`);
}

function parseMilestone(data: Data): Milestone {
  const { fields } = asConstr(data);
  const statusAlt = asConstr(fields[3]).alternative;
  return {
    index: asInt(fields[0]),
    titleHash: asBytes(fields[1]),
    amountLovelace: BigInt(asInt(fields[2])),
    status: statusAlt === 0 ? "Pending" : statusAlt === 1 ? "Approved" : "Rejected",
    evidenceHash: asBytes(fields[4]),
    decidedAt: asInt(fields[5]),
  };
}

/** Parse a RegistryDatum from its Plutus Data representation. */
export function parseRegistryDatum(data: Data): RegistryDatum {
  const { fields } = asConstr(data);
  const approvers = fields[2];
  const milestones = fields[4];
  if (!Array.isArray(approvers) || !Array.isArray(milestones)) {
    throw new Error("Malformed RegistryDatum: approvers/milestones must be lists");
  }
  return {
    grantId: asBytes(fields[0]),
    beneficiary: asBytes(fields[1]),
    approvers: approvers.map(asBytes),
    threshold: asInt(fields[3]),
    milestones: milestones.map(parseMilestone),
  };
}

/** Find the registry UTxO (the one carrying the registry NFT). */
export async function findRegistryUtxo(
  fetcher: Fetcher,
  scripts: GrantScripts,
  networkId: 0 | 1 = 0,
): Promise<{ utxo: UTxO; datum: RegistryDatum }> {
  const unit = scripts.registryPolicy + scripts.registryTokenName;
  const utxos = await fetcher.fetchAddressUTxOs(registryAddress(scripts, networkId));
  const utxo = utxos.find((u) => u.output.amount.some((a) => a.unit === unit && a.quantity === "1"));
  if (!utxo) throw new Error("Registry UTxO not found on-chain (grant not created yet?)");
  if (!utxo.output.plutusData) throw new Error("Registry UTxO carries no inline datum");
  return { utxo, datum: parseRegistryDatum(deserializeDatum(utxo.output.plutusData)) };
}

/**
 * Find a tranche vesting UTxO by matching its inline datum hash against
 * the expected tranche datum (robust across partial claims, which keep
 * the datum byte-identical).
 */
export async function findTrancheUtxo(
  fetcher: Fetcher,
  scripts: GrantScripts,
  plan: GrantPlan,
  trancheIndex: number,
  treasuryKeyHash: string,
  networkId: 0 | 1 = 0,
): Promise<UTxO> {
  const datum = trancheVestingDatum(plan, trancheIndex, scripts.gateHash, treasuryKeyHash);
  const { resolveDataHash } = await import("@meshsdk/core");
  const expectedHash = resolveDataHash(vestingDatumToData(datum)).toLowerCase();
  const utxos = await fetcher.fetchAddressUTxOs(vestingScriptAddress(networkId));
  const utxo = utxos.find(
    (u) =>
      u.output.plutusData !== undefined &&
      hashBytes(Buffer.from(u.output.plutusData, "hex")) === expectedHash,
  );
  if (!utxo) throw new Error(`Tranche ${trancheIndex} vesting UTxO not found on-chain`);
  return utxo;
}

export function lovelaceOf(utxo: UTxO): bigint {
  const entry = utxo.output.amount.find((a) => a.unit === "lovelace");
  return entry ? BigInt(entry.quantity) : 0n;
}
