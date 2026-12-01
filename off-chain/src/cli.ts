/**
 * MilestoneVault CLI.
 *
 *   npm run cli -- plan <grant.json>
 *   npm run cli -- create <grant.json>
 *   npm run cli -- approve <milestoneIndex> <evidenceFile>
 *   npm run cli -- reject <milestoneIndex>
 *   npm run cli -- claim <milestoneIndex>
 *   npm run cli -- recover <milestoneIndex>
 *   npm run cli -- status
 *
 * Environment (.env, never committed):
 *   INDEXER_URL          Yaci store URL (devnet) — or set BLOCKFROST_KEY
 *   BLOCKFROST_KEY       Blockfrost project id (preview/preprod/mainnet)
 *   NETWORK              preview | preprod | mainnet (Blockfrost mode)
 *   TREASURY_MNEMONIC    treasury wallet mnemonic
 *   BENEFICIARY_MNEMONIC beneficiary wallet mnemonic
 *   APPROVER_MNEMONICS   approver mnemonics, separated by ";"
 *   STATE_FILE           grant state path (default ./grant-state.json)
 */

import { readFileSync, writeFileSync } from "node:fs";
import {
  BlockfrostProvider,
  MeshTxBuilder,
  MeshWallet,
  deserializeAddress,
} from "@meshsdk/core";
import {
  buildApproveTx,
  buildClaimTrancheTx,
  buildCreateRegistryTx,
  buildLockTrancheTx,
  buildRecoverTrancheTx,
  buildRegisterGateTx,
  buildRejectTx,
  type ChainContext,
} from "./builders.js";
import { findRegistryUtxo, findTrancheUtxo, lovelaceOf } from "./chain.js";
import { hashBytes } from "./datum.js";
import { planGrant } from "./planner.js";
import { deriveGrantScripts, type GrantScripts } from "./scripts.js";
import { grantStatus } from "./status.js";
import type { GrantInput, GrantPlan, TxInputRef } from "./types.js";
import { YaciProvider, fetchYaciSlotConfig } from "./yaci-provider.js";

interface State {
  input: Omit<GrantInput, "milestones"> & {
    milestones: { title: string; amountLovelace: string; startTime: number; endTime: number }[];
  };
  seedRef: TxInputRef;
  treasuryKeyHash: string;
}

const STATE_FILE = process.env.STATE_FILE ?? "./grant-state.json";

function loadGrantInput(path: string): GrantInput {
  const raw = JSON.parse(readFileSync(path, "utf8"));
  return {
    ...raw,
    milestones: raw.milestones.map((m: { amountLovelace: string }) => ({
      ...m,
      amountLovelace: BigInt(m.amountLovelace),
    })),
  };
}

function saveState(plan: GrantPlan, input: GrantInput, seedRef: TxInputRef, treasuryKeyHash: string) {
  const state: State = {
    input: {
      ...input,
      milestones: input.milestones.map((m) => ({ ...m, amountLovelace: m.amountLovelace.toString() })),
    },
    seedRef,
    treasuryKeyHash,
  };
  writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
  console.log(`State written to ${STATE_FILE} (grantId ${plan.registryDatum.grantId})`);
}

function loadState(): { plan: GrantPlan; scripts: GrantScripts; treasuryKeyHash: string } {
  const state = JSON.parse(readFileSync(STATE_FILE, "utf8")) as State;
  const input: GrantInput = {
    ...state.input,
    milestones: state.input.milestones.map((m) => ({ ...m, amountLovelace: BigInt(m.amountLovelace) })),
  };
  const plan = planGrant(input);
  const scripts = deriveGrantScripts(state.seedRef, plan.registryDatum.grantId);
  return { plan, scripts, treasuryKeyHash: state.treasuryKeyHash };
}

type Provider = YaciProvider | BlockfrostProvider;

async function makeProvider(): Promise<{ provider: Provider; chain: ChainContext; networkId: 0 | 1 }> {
  if (process.env.BLOCKFROST_KEY) {
    const network = (process.env.NETWORK ?? "preview") as "preview" | "preprod" | "mainnet";
    return {
      provider: new BlockfrostProvider(process.env.BLOCKFROST_KEY),
      chain: { network },
      networkId: network === "mainnet" ? 1 : 0,
    };
  }
  const indexer = process.env.INDEXER_URL ?? "http://localhost:8080/api/v1/";
  const provider = new YaciProvider(indexer, process.env.YACI_ADMIN_URL ?? "http://localhost:10000");
  const customSlotConfig = await fetchYaciSlotConfig(indexer);
  return { provider, chain: { network: "preprod", customSlotConfig }, networkId: 0 };
}

function walletFromEnv(provider: Provider, networkId: 0 | 1, envName: string): MeshWallet {
  const mnemonic = process.env[envName];
  if (!mnemonic) throw new Error(`Missing ${envName} in environment`);
  return new MeshWallet({
    networkId,
    fetcher: provider,
    submitter: provider,
    key: { type: "mnemonic", words: mnemonic.trim().split(/\s+/) },
  });
}

function newBuilder(provider: Provider) {
  return new MeshTxBuilder({ fetcher: provider, submitter: provider, evaluator: provider });
}

async function keyHashOf(wallet: MeshWallet): Promise<string> {
  const hash = deserializeAddress(await wallet.getChangeAddress()).pubKeyHash;
  if (!hash) throw new Error("Wallet address has no pubKeyHash");
  return hash;
}

async function waitForTx(provider: Provider, hash: string) {
  const deadline = Date.now() + 300_000;
  while (Date.now() < deadline) {
    try {
      const info = await provider.fetchTxInfo(hash);
      if (info && (info as { block_height?: number }).block_height) return;
    } catch {
      /* not indexed yet */
    }
    await new Promise((r) => setTimeout(r, 3_000));
  }
  throw new Error(`Timed out waiting for tx ${hash}`);
}

async function submit(wallet: MeshWallet, provider: Provider, tx: string, label: string) {
  const hash = await wallet.submitTx(await wallet.signTx(tx));
  console.log(`${label}: ${hash}`);
  await waitForTx(provider, hash);
  return hash;
}

async function main() {
  const [command, ...args] = process.argv.slice(2);

  if (command === "plan") {
    const plan = planGrant(loadGrantInput(args[0]));
    console.log(
      JSON.stringify(plan, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2),
    );
    return;
  }

  const { provider, chain, networkId } = await makeProvider();

  if (command === "create") {
    const input = loadGrantInput(args[0]);
    const plan = planGrant(input);
    const treasury = walletFromEnv(provider, networkId, "TREASURY_MNEMONIC");
    const treasuryKeyHash = await keyHashOf(treasury);
    const treasuryAddress = await treasury.getChangeAddress();
    const utxos = await treasury.getUtxos();
    const seed = utxos.find((u) => u.output.amount.length === 1 && lovelaceOf(u) >= 5_000_000n);
    if (!seed) throw new Error("Treasury wallet needs a pure-ada UTxO >= 5 ADA as registry seed");
    const seedRef = { txHash: seed.input.txHash, outputIndex: seed.input.outputIndex };
    const scripts = deriveGrantScripts(seedRef, plan.registryDatum.grantId);
    const collateral = (await treasury.getCollateral())[0];

    await submit(
      treasury,
      provider,
      await buildCreateRegistryTx({
        txBuilder: newBuilder(provider),
        scripts,
        plan,
        seedUtxo: seed,
        collateralUtxo: collateral,
        utxos,
        changeAddress: treasuryAddress,
        networkId,
      }),
      "create-registry",
    );
    await submit(
      treasury,
      provider,
      await buildRegisterGateTx({
        txBuilder: newBuilder(provider),
        scripts,
        collateralUtxo: (await treasury.getCollateral())[0],
        utxos: await treasury.getUtxos(),
        changeAddress: treasuryAddress,
        networkId,
      }),
      "register-gate",
    );
    for (let i = 0; i < plan.tranches.length; i++) {
      await submit(
        treasury,
        provider,
        await buildLockTrancheTx({
          txBuilder: newBuilder(provider),
          scripts,
          plan,
          trancheIndex: i,
          treasuryKeyHash,
          utxos: await treasury.getUtxos(),
          changeAddress: treasuryAddress,
          networkId,
        }),
        `lock-tranche-${i}`,
      );
    }
    saveState(plan, input, seedRef, treasuryKeyHash);
    return;
  }

  const { plan, scripts, treasuryKeyHash } = loadState();

  if (command === "approve" || command === "reject") {
    const index = Number(args[0]);
    const approverMnemonics = (process.env.APPROVER_MNEMONICS ?? "").split(";").filter(Boolean);
    if (approverMnemonics.length === 0) throw new Error("Missing APPROVER_MNEMONICS");
    const approvers = approverMnemonics.map(
      (words) =>
        new MeshWallet({
          networkId,
          fetcher: provider,
          submitter: provider,
          key: { type: "mnemonic", words: words.trim().split(/\s+/) },
        }),
    );
    const signerHashes = await Promise.all(approvers.map(keyHashOf));
    const { utxo: registryUtxo, datum } = await findRegistryUtxo(provider, scripts, networkId);
    const params = {
      txBuilder: newBuilder(provider),
      scripts,
      registryUtxo,
      currentDatum: datum,
      milestoneIndex: index,
      signerHashes,
      collateralUtxo: (await approvers[0].getCollateral())[0],
      utxos: await approvers[0].getUtxos(),
      changeAddress: await approvers[0].getChangeAddress(),
      now: Date.now(),
      chain,
    };
    const tx =
      command === "approve"
        ? await buildApproveTx({ ...params, evidenceHash: hashBytes(readFileSync(args[1])) })
        : await buildRejectTx(params);
    let signed = tx;
    for (const w of approvers) signed = await w.signTx(signed, true);
    const hash = await approvers[0].submitTx(signed);
    console.log(`${command}-milestone-${index}: ${hash}`);
    await waitForTx(provider, hash);
    return;
  }

  if (command === "claim") {
    const index = Number(args[0]);
    const beneficiary = walletFromEnv(provider, networkId, "BENEFICIARY_MNEMONIC");
    const { utxo: registryUtxo } = await findRegistryUtxo(provider, scripts, networkId);
    const vestingUtxo = await findTrancheUtxo(provider, scripts, plan, index, treasuryKeyHash, networkId);
    await submit(
      beneficiary,
      provider,
      await buildClaimTrancheTx({
        txBuilder: newBuilder(provider),
        scripts,
        plan,
        trancheIndex: index,
        treasuryKeyHash,
        vestingUtxo,
        registryUtxo,
        beneficiaryAddress: await beneficiary.getChangeAddress(),
        collateralUtxo: (await beneficiary.getCollateral())[0],
        utxos: await beneficiary.getUtxos(),
        now: Date.now(),
        chain,
      }),
      `claim-tranche-${index}`,
    );
    return;
  }

  if (command === "recover") {
    const index = Number(args[0]);
    const treasury = walletFromEnv(provider, networkId, "TREASURY_MNEMONIC");
    const vestingUtxo = await findTrancheUtxo(provider, scripts, plan, index, treasuryKeyHash, networkId);
    await submit(
      treasury,
      provider,
      await buildRecoverTrancheTx({
        txBuilder: newBuilder(provider),
        scripts,
        plan,
        trancheIndex: index,
        treasuryKeyHash,
        vestingUtxo,
        lockerAddress: await treasury.getChangeAddress(),
        collateralUtxo: (await treasury.getCollateral())[0],
        utxos: await treasury.getUtxos(),
        now: Date.now(),
        chain,
      }),
      `recover-tranche-${index}`,
    );
    return;
  }

  if (command === "status") {
    const { datum } = await findRegistryUtxo(provider, scripts, networkId);
    const remaining = new Map<number, bigint>();
    for (let i = 0; i < plan.tranches.length; i++) {
      try {
        const u = await findTrancheUtxo(provider, scripts, plan, i, treasuryKeyHash, networkId);
        remaining.set(i, lovelaceOf(u));
      } catch {
        remaining.set(i, 0n);
      }
    }
    const status = grantStatus(plan, datum, remaining, Date.now());
    console.log(JSON.stringify(status, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2));
    return;
  }

  throw new Error(`Unknown command: ${command}. Expected plan|create|approve|reject|claim|recover|status`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
