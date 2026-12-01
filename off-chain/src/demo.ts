/**
 * MilestoneVault end-to-end demo on a Yaci devnet.
 *
 * Runs the full grant lifecycle with real transactions:
 *   create registry -> register gate -> lock tranches ->
 *   claim-before-approval REJECTED -> approve -> partial claim ->
 *   full claim -> reject -> claim-after-reject REJECTED -> recover.
 *
 * Usage: start a devnet (`just -f ../devnet/Justfile dev`), then
 * `npm run demo`. Prints every tx hash; exits non-zero on any failure.
 */

import {
  MeshTxBuilder,
  MeshWallet,
  deserializeAddress,
  type UTxO,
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
import { hashText } from "./datum.js";
import { planGrant } from "./planner.js";
import { deriveGrantScripts, registryAddress } from "./scripts.js";
import { grantStatus } from "./status.js";
import { YaciProvider, fetchYaciSlotConfig } from "./yaci-provider.js";

const INDEXER_URL = process.env.INDEXER_URL ?? "http://localhost:8080/api/v1/";
const ADMIN_URL = process.env.YACI_ADMIN_URL ?? "http://localhost:10000";
const ADA = 1_000_000n;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
function log(step: string, detail = "") {
  console.log(`[demo] ${step}${detail ? ` — ${detail}` : ""}`);
}
function assert(cond: boolean, message: string) {
  if (!cond) throw new Error(`ASSERT FAILED: ${message}`);
}

async function topup(address: string, ada: number) {
  // The devnet faucet spends its own UTxOs; rapid consecutive topups can
  // race the faucet's UTxO selection and fail with HTTP 500. Retry with
  // backoff instead of aborting the demo.
  let lastError = "";
  for (let attempt = 1; attempt <= 8; attempt++) {
    try {
      const res = await fetch(`${ADMIN_URL}/local-cluster/api/addresses/topup`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ address, adaAmount: ada }),
        signal: AbortSignal.timeout(90_000),
      });
      if (res.ok) return;
      lastError = `HTTP ${res.status} ${await res.text()}`;
    } catch (e) {
      lastError = e instanceof Error ? e.message : String(e);
    }
    await sleep(3_000 * attempt);
  }
  throw new Error(`Topup failed after retries: ${lastError}`);
}

async function waitForTx(provider: YaciProvider, hash: string, label: string) {
  const deadline = Date.now() + 180_000;
  while (Date.now() < deadline) {
    try {
      // Query the indexer directly: Mesh's fetchTxInfo shape does not
      // reliably expose block_height for Yaci Store responses.
      const res = await fetch(`${INDEXER_URL.replace(/\/+$/, "")}/txs/${hash}`, {
        signal: AbortSignal.timeout(10_000),
      });
      if (res.ok) {
        const info = (await res.json()) as { block_height?: number };
        if (info.block_height) {
          log(`${label} confirmed`, hash);
          return;
        }
      }
    } catch {
      /* not indexed yet */
    }
    await sleep(2_000);
  }
  throw new Error(`Timed out waiting for ${label} tx ${hash}`);
}

async function makeWallet(provider: YaciProvider, ada: number) {
  const words = MeshWallet.brew() as string[];
  const wallet = new MeshWallet({
    networkId: 0,
    fetcher: provider,
    submitter: provider,
    key: { type: "mnemonic", words },
  });
  const address = await wallet.getChangeAddress();
  // Several topups => several UTxOs (fees + collateral + seed). Wait for
  // each topup to land before requesting the next one.
  for (let i = 0; i < 3; i++) {
    const before = (await provider.fetchAddressUTxOs(address)).length;
    await topup(address, ada);
    const deadline = Date.now() + 60_000;
    while (Date.now() < deadline) {
      const nowCount = (await provider.fetchAddressUTxOs(address)).length;
      if (nowCount > before) break;
      await sleep(2_000);
    }
  }
  await sleep(3_000);
  const keyHash = deserializeAddress(address).pubKeyHash;
  if (!keyHash) throw new Error("Wallet address has no pubKeyHash");
  return { wallet, address, keyHash };
}

function newBuilder(provider: YaciProvider) {
  return new MeshTxBuilder({ fetcher: provider, submitter: provider, evaluator: provider });
}

async function collateralOf(wallet: MeshWallet): Promise<UTxO> {
  const collateral = await wallet.getCollateral();
  if (collateral.length === 0) throw new Error("Wallet has no collateral UTxO");
  return collateral[0];
}

async function balanceOf(provider: YaciProvider, address: string): Promise<bigint> {
  const utxos = await provider.fetchAddressUTxOs(address);
  return utxos.reduce((s, u) => s + lovelaceOf(u), 0n);
}

async function main() {
  const provider = new YaciProvider(INDEXER_URL, ADMIN_URL);
  const customSlotConfig = await fetchYaciSlotConfig(INDEXER_URL);
  const chain: ChainContext = { network: "preprod", customSlotConfig, networkId: 0 };
  log("devnet slot config", JSON.stringify(customSlotConfig));

  const treasury = await makeWallet(provider, 150);
  const beneficiary = await makeWallet(provider, 20);
  const approverA = await makeWallet(provider, 20);
  const approverB = await makeWallet(provider, 20);
  const approverC = await makeWallet(provider, 20);
  log("wallets funded", `treasury=${treasury.address}`);

  const now = Date.now();
  const plan = planGrant({
    charter: "MilestoneVault demo grant: two-milestone open-source delivery",
    beneficiary: beneficiary.keyHash,
    approvers: [approverA.keyHash, approverB.keyHash, approverC.keyHash],
    threshold: 2,
    milestones: [
      {
        title: "Milestone 1: working prototype",
        amountLovelace: 40n * ADA,
        startTime: now + 5_000,
        endTime: now + 240_000,
      },
      {
        title: "Milestone 2: production release",
        amountLovelace: 60n * ADA,
        startTime: now + 120_000,
        endTime: now + 420_000,
      },
    ],
    recoveryGraceMs: 120_000,
  });
  log("grant planned", `grantId=${plan.registryDatum.grantId} total=${plan.totalLovelace} lovelace`);

  const treasuryUtxos = await treasury.wallet.getUtxos();
  const seed = treasuryUtxos.find((u) => u.output.amount.length === 1 && lovelaceOf(u) >= 5n * ADA);
  if (!seed) throw new Error("No suitable seed UTxO in treasury wallet");
  const scripts = deriveGrantScripts(
    { txHash: seed.input.txHash, outputIndex: seed.input.outputIndex },
    plan.registryDatum.grantId,
  );
  log("scripts derived", `registryPolicy=${scripts.registryPolicy} gateHash=${scripts.gateHash}`);
  log("registry address", registryAddress(scripts, 0));

  // 1) Create registry
  let tx = await buildCreateRegistryTx({
    txBuilder: newBuilder(provider),
    scripts,
    plan,
    seedUtxo: seed,
    collateralUtxo: await collateralOf(treasury.wallet),
    utxos: await treasury.wallet.getUtxos(),
    changeAddress: treasury.address,
    networkId: 0,
  });
  let hash = await treasury.wallet.submitTx(await treasury.wallet.signTx(tx));
  await waitForTx(provider, hash, "create-registry");

  // 2) Register gate stake credential
  tx = await buildRegisterGateTx({
    txBuilder: newBuilder(provider),
    scripts,
    collateralUtxo: await collateralOf(treasury.wallet),
    utxos: await treasury.wallet.getUtxos(),
    changeAddress: treasury.address,
    networkId: 0,
  });
  hash = await treasury.wallet.submitTx(await treasury.wallet.signTx(tx));
  await waitForTx(provider, hash, "register-gate");

  // 3) Lock both tranches
  for (const i of [0, 1]) {
    tx = await buildLockTrancheTx({
      txBuilder: newBuilder(provider),
      scripts,
      plan,
      trancheIndex: i,
      treasuryKeyHash: treasury.keyHash,
      utxos: await treasury.wallet.getUtxos(),
      changeAddress: treasury.address,
      networkId: 0,
    });
    hash = await treasury.wallet.submitTx(await treasury.wallet.signTx(tx));
    await waitForTx(provider, hash, `lock-tranche-${i}`);
  }

  const claimParams = async (trancheIndex: number) => {
    const { utxo: registryUtxo } = await findRegistryUtxo(provider, scripts, 0);
    const vestingUtxo = await findTrancheUtxo(provider, scripts, plan, trancheIndex, treasury.keyHash, 0);
    return {
      txBuilder: newBuilder(provider),
      scripts,
      plan,
      trancheIndex,
      treasuryKeyHash: treasury.keyHash,
      vestingUtxo,
      registryUtxo,
      beneficiaryAddress: beneficiary.address,
      collateralUtxo: await collateralOf(beneficiary.wallet),
      utxos: await beneficiary.wallet.getUtxos(),
      now: Date.now(),
      chain,
    };
  };

  // 4) Claim before approval must fail (gate G1)
  await sleep(8_000);
  let rejected = false;
  try {
    const badTx = await buildClaimTrancheTx(await claimParams(0));
    const badHash = await beneficiary.wallet.submitTx(await beneficiary.wallet.signTx(badTx));
    await waitForTx(provider, badHash, "claim-before-approval");
  } catch (err) {
    rejected = true;
    log("claim-before-approval rejected as expected", String(err).slice(0, 160));
  }
  assert(rejected, "claim before approval must be rejected by the gate");

  // 5) Approve milestone 0 (approvers A+B, threshold 2)
  const evidenceHash = hashText("evidence bundle: prototype demo recording + repo tag v0.1");
  {
    const { utxo: registryUtxo, datum } = await findRegistryUtxo(provider, scripts, 0);
    tx = await buildApproveTx({
      txBuilder: newBuilder(provider),
      scripts,
      registryUtxo,
      currentDatum: datum,
      milestoneIndex: 0,
      evidenceHash,
      signerHashes: [approverA.keyHash, approverB.keyHash],
      collateralUtxo: await collateralOf(approverA.wallet),
      utxos: await approverA.wallet.getUtxos(),
      changeAddress: approverA.address,
      now: Date.now(),
      chain,
    });
    let signed = await approverA.wallet.signTx(tx, true);
    signed = await approverB.wallet.signTx(signed, true);
    hash = await approverA.wallet.submitTx(signed);
    await waitForTx(provider, hash, "approve-milestone-0");
  }

  // 6) Partial claim mid-window (target ~40% vested so both the payout
  // and the locked remainder are substantial)
  const partialTarget =
    plan.tranches[0].startTime + Math.floor((plan.tranches[0].endTime - plan.tranches[0].startTime) * 0.4);
  const partialWait = partialTarget - Date.now();
  if (partialWait > 0) {
    log("waiting for mid-window partial claim point", `${Math.round(partialWait / 1000)}s`);
    await sleep(partialWait);
  }
  const beneficiaryBefore = await balanceOf(provider, beneficiary.address);
  tx = await buildClaimTrancheTx(await claimParams(0));
  hash = await beneficiary.wallet.submitTx(await beneficiary.wallet.signTx(tx));
  await waitForTx(provider, hash, "partial-claim-0");
  const beneficiaryAfterPartial = await balanceOf(provider, beneficiary.address);
  assert(beneficiaryAfterPartial > beneficiaryBefore, "partial claim must pay the beneficiary");
  log("partial claim paid", `${beneficiaryAfterPartial - beneficiaryBefore} lovelace (net of fees)`);

  // 7) Full claim after tranche 0 end
  const waitMs = plan.tranches[0].endTime + 3_000 - Date.now();
  if (waitMs > 0) {
    log("waiting for tranche 0 to fully vest", `${Math.round(waitMs / 1000)}s`);
    await sleep(waitMs);
  }
  tx = await buildClaimTrancheTx(await claimParams(0));
  hash = await beneficiary.wallet.submitTx(await beneficiary.wallet.signTx(tx));
  await waitForTx(provider, hash, "full-claim-0");
  const beneficiaryAfterFull = await balanceOf(provider, beneficiary.address);
  assert(beneficiaryAfterFull > beneficiaryAfterPartial, "full claim must pay the remainder");
  log("full claim paid", `${beneficiaryAfterFull - beneficiaryAfterPartial} lovelace (net of fees)`);

  // 8) Reject milestone 1 (approvers A+C)
  {
    const { utxo: registryUtxo, datum } = await findRegistryUtxo(provider, scripts, 0);
    tx = await buildRejectTx({
      txBuilder: newBuilder(provider),
      scripts,
      registryUtxo,
      currentDatum: datum,
      milestoneIndex: 1,
      signerHashes: [approverA.keyHash, approverC.keyHash],
      collateralUtxo: await collateralOf(approverA.wallet),
      utxos: await approverA.wallet.getUtxos(),
      changeAddress: approverA.address,
      now: Date.now(),
      chain,
    });
    let signed = await approverA.wallet.signTx(tx, true);
    signed = await approverC.wallet.signTx(signed, true);
    hash = await approverA.wallet.submitTx(signed);
    await waitForTx(provider, hash, "reject-milestone-1");
  }

  // 9) Claim rejected tranche must fail
  rejected = false;
  try {
    const badTx = await buildClaimTrancheTx(await claimParams(1));
    const badHash = await beneficiary.wallet.submitTx(await beneficiary.wallet.signTx(badTx));
    await waitForTx(provider, badHash, "claim-rejected");
  } catch (err) {
    rejected = true;
    log("claim-after-reject rejected as expected", String(err).slice(0, 160));
  }
  assert(rejected, "claim of a rejected milestone must be rejected by the gate");

  // 10) Treasury recovers tranche 1 after recoveryTime
  const recoverWait = plan.tranches[1].recoveryTime + 3_000 - Date.now();
  if (recoverWait > 0) {
    log("waiting for tranche 1 recovery time", `${Math.round(recoverWait / 1000)}s`);
    await sleep(recoverWait);
  }
  const treasuryBefore = await balanceOf(provider, treasury.address);
  {
    const vestingUtxo = await findTrancheUtxo(provider, scripts, plan, 1, treasury.keyHash, 0);
    tx = await buildRecoverTrancheTx({
      txBuilder: newBuilder(provider),
      scripts,
      plan,
      trancheIndex: 1,
      treasuryKeyHash: treasury.keyHash,
      vestingUtxo,
      lockerAddress: treasury.address,
      collateralUtxo: await collateralOf(treasury.wallet),
      utxos: await treasury.wallet.getUtxos(),
      now: Date.now(),
      chain,
    });
    hash = await treasury.wallet.submitTx(await treasury.wallet.signTx(tx));
    await waitForTx(provider, hash, "recover-tranche-1");
  }
  const treasuryAfter = await balanceOf(provider, treasury.address);
  assert(treasuryAfter > treasuryBefore, "recovery must return funds to the treasury");
  log("recovery paid", `${treasuryAfter - treasuryBefore} lovelace (net of fees)`);

  // Final status from chain state
  const { datum: finalDatum } = await findRegistryUtxo(provider, scripts, 0);
  const status = grantStatus(plan, finalDatum, new Map([[0, 0n], [1, 0n]]), Date.now());
  log("final grant status", JSON.stringify(status, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2));
  assert(status.tranches[0].status === "Approved", "milestone 0 must end Approved");
  assert(status.tranches[1].status === "Rejected", "milestone 1 must end Rejected");
  log("DEMO PASSED: full MilestoneVault lifecycle verified on-chain");
}

main().catch((err) => {
  console.error("[demo] FAILED:", err);
  process.exit(1);
});
