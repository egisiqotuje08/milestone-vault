/**
 * Script derivation: apply validator parameters from the Aiken blueprint.
 *
 * Two parameterized scripts serve one grant:
 * - `milestone_registry(seed_utxo, token_name)` — its hash is the registry
 *   NFT policy and the registry address payment credential.
 * - `milestone_gate(registry_policy, registry_token, grant_id, vesting_hash)`
 *   — its hash is the script credential named as `beneficiary` in every
 *   tranche's ContractsLibrary vesting datum.
 */

import {
  applyParamsToScript,
  resolveScriptHash,
  serializePlutusScript,
  serializeRewardAddress,
} from "@meshsdk/core";
import { vestingScript } from "@contracts-library/meshjs";
import blueprint from "./blueprint.json" with { type: "json" };
import { REGISTRY_TOKEN_NAME, outputReferenceToData } from "./datum.js";
import type { TxInputRef } from "./types.js";

interface BlueprintValidator {
  title: string;
  hash: string;
  compiledCode: string;
}

function validatorCode(title: string): string {
  const validators = (blueprint as { validators: BlueprintValidator[] }).validators;
  const found = validators.find((v) => v.title === title);
  if (!found) throw new Error(`Validator ${title} not found in blueprint`);
  return found.compiledCode;
}

export interface GrantScripts {
  registryMintCode: string;
  registrySpendCode: string;
  /** Registry script hash = NFT policy id. */
  registryPolicy: string;
  registryTokenName: string;
  gateCode: string;
  /** Gate script hash = vesting beneficiary credential. */
  gateHash: string;
  /** ContractsLibrary vesting script hash the gate is bound to. */
  vestingHash: string;
}

/** Derive both parameterized scripts for a grant. Deterministic. */
export function deriveGrantScripts(seedRef: TxInputRef, grantId: string): GrantScripts {
  const registryParams = [outputReferenceToData(seedRef), REGISTRY_TOKEN_NAME];
  const registryMintCode = applyParamsToScript(
    validatorCode("milestone_registry.milestone_registry.mint"),
    registryParams,
  );
  const registrySpendCode = applyParamsToScript(
    validatorCode("milestone_registry.milestone_registry.spend"),
    registryParams,
  );
  const registryPolicy = resolveScriptHash(registrySpendCode, "V3");
  if (resolveScriptHash(registryMintCode, "V3") !== registryPolicy) {
    throw new Error("Registry mint/spend script hashes diverge after parameterization");
  }

  const vestingHash = resolveScriptHash(vestingScript().code, "V3");
  const gateCode = applyParamsToScript(
    validatorCode("milestone_gate.milestone_gate.withdraw"),
    [registryPolicy, REGISTRY_TOKEN_NAME, grantId, vestingHash],
  );
  const gateHash = resolveScriptHash(gateCode, "V3");

  return {
    registryMintCode,
    registrySpendCode,
    registryPolicy,
    registryTokenName: REGISTRY_TOKEN_NAME,
    gateCode,
    gateHash,
    vestingHash,
  };
}

/** Bech32 registry script address for a network id (0 = testnet/devnet). */
export function registryAddress(scripts: GrantScripts, networkId: 0 | 1 = 0): string {
  return serializePlutusScript(
    { code: scripts.registrySpendCode, version: "V3" },
    undefined,
    networkId,
  ).address;
}

/** Bech32 reward address of the gate stake credential (withdraw-0 target). */
export function gateRewardAddress(scripts: GrantScripts, networkId: 0 | 1 = 0): string {
  return serializeRewardAddress(scripts.gateHash, true, networkId);
}
