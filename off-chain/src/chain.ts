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

type RawData =
  | Data
  | { constructor: bigint | number; fields: RawData[] }
  | { bytes: string }
  | { int: bigint | number }
  | { list: RawData[] };

function describe(data: unknown): string {
  return JSON.stringify(data, (_k, v) => (typeof v === "bigint" ? `bigint:${v}` : v));
}

function asConstr(data: RawData): { alternative: number; fields: RawData[] } {
  if (typeof data === "object" && data !== null) {
    if ("alternative" in data && "fields" in data) {
      const d = data as { alternative: number; fields: RawData[] };
      return { alternative: Number(d.alternative), fields: d.fields };
    }
    if ("constructor" in data && "fields" in data) {
      const d = data as { constructor: bigint | number; fields: RawData[] };
      return { alternative: Number(d.constructor), fields: d.fields };
    }
  }
  throw new Error(`Expected Plutus constructor Data, got: ${describe(data)}`);
}

function asBytes(data: RawData): string {
  if (typeof data === "string") return data.toLowerCase();
  if (typeof data === "object" && data !== null && "bytes" in data) {
    return (data as { bytes: string }).bytes.toLowerCase();
  }
  throw new Error(`Expected bytes Data, got: ${describe(data)}`);
}

function asInt(data: RawData): number {
  if (typeof data === "number") return data;
  if (typeof data === "bigint") return Number(data);
  if (typeof data === "object" && data !== null && "int" in data) {
    return Number((data as { int: bigint | number }).int);
  }
  throw new Error(`Expected int Data, got: ${describe(data)}`);
}

function asList(data: RawData): RawData[] {
  if (Array.isArray(data)) return data as RawData[];
  if (typeof data === "object" && data !== null && "list" in data) {
    return (data as { list: RawData[] }).list;
  }
  throw new Error(`Expected list Data, got: ${describe(data)}`);
}

function parseMilestone(data: RawData): Milestone {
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
  const { fields } = asConstr(data as RawData);
  return {
    grantId: asBytes(fields[0]),
    beneficiary: asBytes(fields[1]),
    approvers: asList(fields[2]).map(asBytes),
    threshold: asInt(fields[3]),
    milestones: asList(fields[4]).map(parseMilestone),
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
