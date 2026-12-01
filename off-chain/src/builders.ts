/**
 * Transaction builders for MilestoneVault. Each returns unsigned tx hex
 * from a configured MeshTxBuilder; signing/submission is the caller's
 * wallet responsibility (same convention as ContractsLibrary builders).
 *
 * Tranche locking/claiming/recovery delegate to ContractsLibrary
 * (`buildLockTx` / `buildClaimTx` / `buildCancelTx`) — MilestoneVault
 * adds the registry, the gate authorizer, and the reference input.
 */

import {
  type MeshTxBuilder,
  SLOT_CONFIG_NETWORK,
  type SlotConfig,
  type UTxO,
  mConStr0,
  unixTimeToEnclosingSlot,
} from "@meshsdk/core";
import {
  buildCancelTx,
  buildClaimTx,
  buildLockTx,
  type Network,
} from "@contracts-library/meshjs";
import {
  approveRedeemer,
  claimMilestoneRedeemer,
  mintRegistryRedeemer,
  registryDatumToData,
  rejectRedeemer,
} from "./datum.js";
import { trancheVestingDatum } from "./planner.js";
import { gateRewardAddress, registryAddress, type GrantScripts } from "./scripts.js";
import type { GrantPlan, RegistryDatum, TxInputRef } from "./types.js";

/** Lovelace carried by the registry UTxO (covers min-UTxO for datum+NFT). */
export const REGISTRY_LOVELACE = 2_500_000n;

export interface ChainContext {
  network?: Network;
  /** Required off public networks (Yaci devnet): slot config for time→slot. */
  customSlotConfig?: SlotConfig;
  networkId?: 0 | 1;
}

/** Enclosing slot + its start time (the `now` a validator reads). */
export function slotBoundMs(nowMs: number, ctx: ChainContext): { slot: number; startMs: number } {
  const config = ctx.customSlotConfig ?? SLOT_CONFIG_NETWORK[ctx.network ?? "preprod"];
  const slot = unixTimeToEnclosingSlot(nowMs, config);
  const startMs = config.zeroTime + (slot - config.zeroSlot) * config.slotLength;
  return { slot, startMs };
}

function lovelaceOf(utxo: UTxO): bigint {
  const entry = utxo.output.amount.find((a) => a.unit === "lovelace");
  return entry ? BigInt(entry.quantity) : 0n;
}

export interface CreateRegistryParams {
  txBuilder: MeshTxBuilder;
  scripts: GrantScripts;
  plan: GrantPlan;
  /** Seed UTxO consumed by the mint (its ref parameterizes the script). */
  seedUtxo: UTxO;
  collateralUtxo: UTxO;
  utxos: UTxO[];
  changeAddress: string;
  networkId?: 0 | 1;
}

/** Mint the registry NFT and create the registry UTxO (spec §4.1 step 1). */
export async function buildCreateRegistryTx(p: CreateRegistryParams): Promise<string> {
  const nftUnit = p.scripts.registryPolicy + p.scripts.registryTokenName;
  return p.txBuilder
    .txIn(
      p.seedUtxo.input.txHash,
      p.seedUtxo.input.outputIndex,
      p.seedUtxo.output.amount,
      p.seedUtxo.output.address,
    )
    .mintPlutusScriptV3()
    .mint("1", p.scripts.registryPolicy, p.scripts.registryTokenName)
    .mintingScript(p.scripts.registryMintCode)
    .mintRedeemerValue(mintRegistryRedeemer())
    .txOut(registryAddress(p.scripts, p.networkId ?? 0), [
      { unit: "lovelace", quantity: REGISTRY_LOVELACE.toString() },
      { unit: nftUnit, quantity: "1" },
    ])
    .txOutInlineDatumValue(registryDatumToData(p.plan.registryDatum))
    .txInCollateral(
      p.collateralUtxo.input.txHash,
      p.collateralUtxo.input.outputIndex,
      p.collateralUtxo.output.amount,
      p.collateralUtxo.output.address,
    )
    .changeAddress(p.changeAddress)
    .selectUtxosFrom(p.utxos)
    .complete();
}

export interface RegisterGateParams {
  txBuilder: MeshTxBuilder;
  scripts: GrantScripts;
  collateralUtxo: UTxO;
  utxos: UTxO[];
  changeAddress: string;
  networkId?: 0 | 1;
}

/**
 * Register the gate stake credential once (spec §4.1 step 2, G4).
 * The registration deposit is refundable on deregistration.
 */
export async function buildRegisterGateTx(p: RegisterGateParams): Promise<string> {
  return p.txBuilder
    .registerStakeCertificate(gateRewardAddress(p.scripts, p.networkId ?? 0))
    .certificateScript(p.scripts.gateCode, "V3")
    .certificateRedeemerValue(mConStr0([]))
    .txInCollateral(
      p.collateralUtxo.input.txHash,
      p.collateralUtxo.input.outputIndex,
      p.collateralUtxo.output.amount,
      p.collateralUtxo.output.address,
    )
    .changeAddress(p.changeAddress)
    .selectUtxosFrom(p.utxos)
    .complete();
}

export interface LockTrancheParams {
  txBuilder: MeshTxBuilder;
  scripts: GrantScripts;
  plan: GrantPlan;
  trancheIndex: number;
  treasuryKeyHash: string;
  utxos: UTxO[];
  changeAddress: string;
  networkId?: 0 | 1;
}

/** Lock one tranche into ContractsLibrary vesting (spec §4.1 step 3). */
export async function buildLockTrancheTx(p: LockTrancheParams): Promise<string> {
  const datum = trancheVestingDatum(p.plan, p.trancheIndex, p.scripts.gateHash, p.treasuryKeyHash);
  return buildLockTx({
    txBuilder: p.txBuilder,
    datum,
    utxos: p.utxos,
    changeAddress: p.changeAddress,
    networkId: p.networkId ?? 0,
  });
}

export interface DecisionParams {
  txBuilder: MeshTxBuilder;
  scripts: GrantScripts;
  /** Current registry UTxO (spent and recreated with the decision). */
  registryUtxo: UTxO;
  /** Registry datum as currently on-chain. */
  currentDatum: RegistryDatum;
  milestoneIndex: number;
  /** Approver key hashes that will sign (must reach threshold). */
  signerHashes: string[];
  collateralUtxo: UTxO;
  utxos: UTxO[];
  changeAddress: string;
  /** Decision time, POSIX ms; becomes the validity lower bound. */
  now: number;
  chain?: ChainContext;
}

async function buildDecisionTx(
  p: DecisionParams,
  decide: (decidedAt: number) => { datum: RegistryDatum; redeemer: ReturnType<typeof approveRedeemer> },
): Promise<string> {
  const ctx = p.chain ?? {};
  const { slot, startMs } = slotBoundMs(p.now, ctx);
  const { datum: nextDatum, redeemer } = decide(startMs);

  p.txBuilder
    .spendingPlutusScriptV3()
    .txIn(
      p.registryUtxo.input.txHash,
      p.registryUtxo.input.outputIndex,
      p.registryUtxo.output.amount,
      p.registryUtxo.output.address,
    )
    .txInInlineDatumPresent()
    .txInRedeemerValue(redeemer)
    .txInScript(p.scripts.registrySpendCode)
    // Continuation is output 0 (redeemer out_ix = 0): same address, NFT
    // preserved, lovelace preserved, datum = minimal mutation (spec R3).
    .txOut(p.registryUtxo.output.address, [
      { unit: "lovelace", quantity: lovelaceOf(p.registryUtxo).toString() },
      { unit: p.scripts.registryPolicy + p.scripts.registryTokenName, quantity: "1" },
    ])
    .txOutInlineDatumValue(registryDatumToData(nextDatum));

  for (const hash of p.signerHashes) p.txBuilder.requiredSignerHash(hash);

  return p.txBuilder
    .invalidBefore(slot)
    .txInCollateral(
      p.collateralUtxo.input.txHash,
      p.collateralUtxo.input.outputIndex,
      p.collateralUtxo.output.amount,
      p.collateralUtxo.output.address,
    )
    .changeAddress(p.changeAddress)
    .selectUtxosFrom(p.utxos)
    .complete();
}

/** Approve a milestone with its evidence hash (spec §4.2, R4). */
export async function buildApproveTx(
  p: DecisionParams & { evidenceHash: string },
): Promise<string> {
  if (!/^[0-9a-f]{64}$/.test(p.evidenceHash.toLowerCase())) {
    throw new Error("evidenceHash must be 32 bytes (64 hex chars)");
  }
  return buildDecisionTx(p, (decidedAt) => ({
    datum: {
      ...p.currentDatum,
      milestones: p.currentDatum.milestones.map((m) =>
        m.index === p.milestoneIndex
          ? { ...m, status: "Approved" as const, evidenceHash: p.evidenceHash.toLowerCase(), decidedAt }
          : m,
      ),
    },
    redeemer: approveRedeemer(p.milestoneIndex, p.evidenceHash.toLowerCase(), 0),
  }));
}

/** Reject a milestone (spec §4.2). Funds stay locked until recovery. */
export async function buildRejectTx(p: DecisionParams): Promise<string> {
  return buildDecisionTx(p, (decidedAt) => ({
    datum: {
      ...p.currentDatum,
      milestones: p.currentDatum.milestones.map((m) =>
        m.index === p.milestoneIndex
          ? { ...m, status: "Rejected" as const, evidenceHash: "", decidedAt }
          : m,
      ),
    },
    redeemer: rejectRedeemer(p.milestoneIndex, 0),
  }));
}

export interface ClaimTrancheParams {
  txBuilder: MeshTxBuilder;
  scripts: GrantScripts;
  plan: GrantPlan;
  trancheIndex: number;
  treasuryKeyHash: string;
  /** The tranche vesting UTxO being claimed. */
  vestingUtxo: UTxO;
  /** Registry UTxO, referenced (not spent) so the gate can read it. */
  registryUtxo: UTxO;
  beneficiaryAddress: string;
  collateralUtxo: UTxO;
  utxos: UTxO[];
  now: number;
  chain?: ChainContext;
}

/**
 * Claim the vested portion of an approved tranche (spec §4.3).
 * Delegates to ContractsLibrary `buildClaimTx` with the gate as the
 * script authorizer; adds the registry reference input and the
 * beneficiary required signer the gate checks (G1/G2).
 */
export async function buildClaimTrancheTx(p: ClaimTrancheParams): Promise<string> {
  const datum = trancheVestingDatum(p.plan, p.trancheIndex, p.scripts.gateHash, p.treasuryKeyHash);
  p.txBuilder
    .readOnlyTxInReference(p.registryUtxo.input.txHash, p.registryUtxo.input.outputIndex)
    .requiredSignerHash(p.plan.registryDatum.beneficiary);
  // The vesting validator reads `now` as the validity range's lower bound
  // (the enclosing slot's start), while buildClaimTx computes the
  // remainder from the `now` it is given. Align the two: pass the slot
  // start so the off-chain remainder equals the on-chain requirement
  // exactly (a sub-second wall-clock lead would underfund the
  // continuation and fail evaluation).
  const { startMs } = slotBoundMs(p.now, p.chain ?? {});
  return buildClaimTx({
    txBuilder: p.txBuilder,
    vestingUtxo: p.vestingUtxo,
    datum,
    now: startMs,
    beneficiaryAddress: p.beneficiaryAddress,
    collateralUtxo: p.collateralUtxo,
    utxos: p.utxos,
    authorizer: {
      scriptCbor: p.scripts.gateCode,
      redeemer: claimMilestoneRedeemer(p.trancheIndex),
    },
    network: p.chain?.network ?? "preprod",
    customSlotConfig: p.chain?.customSlotConfig,
  });
}

export interface RecoverTrancheParams {
  txBuilder: MeshTxBuilder;
  scripts: GrantScripts;
  plan: GrantPlan;
  trancheIndex: number;
  treasuryKeyHash: string;
  vestingUtxo: UTxO;
  lockerAddress: string;
  collateralUtxo: UTxO;
  utxos: UTxO[];
  now: number;
  chain?: ChainContext;
}

/** Treasury recovers a tranche remainder after recoveryTime (spec §4.4). */
export async function buildRecoverTrancheTx(p: RecoverTrancheParams): Promise<string> {
  const datum = trancheVestingDatum(p.plan, p.trancheIndex, p.scripts.gateHash, p.treasuryKeyHash);
  // Cancel requires the validity lower bound to be strictly after
  // recovery_time; align `now` to a slot start past it.
  const ctx = p.chain ?? {};
  const config = ctx.customSlotConfig ?? SLOT_CONFIG_NETWORK[ctx.network ?? "preprod"];
  let { startMs } = slotBoundMs(p.now, ctx);
  if (startMs <= datum.recoveryTime) startMs += config.slotLength;
  return buildCancelTx({
    txBuilder: p.txBuilder,
    vestingUtxo: p.vestingUtxo,
    datum,
    now: startMs,
    lockerAddress: p.lockerAddress,
    collateralUtxo: p.collateralUtxo,
    utxos: p.utxos,
    network: p.chain?.network ?? "preprod",
    customSlotConfig: p.chain?.customSlotConfig,
  });
}

export type { TxInputRef };
