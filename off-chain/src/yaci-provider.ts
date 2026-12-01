/**
 * Yaci devnet provider. Adapted from the cardano-init MeshJS template
 * (input-output-hk/cardano-init, templates/meshjs): Mesh's YaciProvider
 * expects HTTP 202 from evaluation/submission while Yaci Store returns
 * 200, and leaves cost models unimplemented. This subclass fixes both.
 */

import { YaciProvider as MeshYaciProvider } from "@meshsdk/core";

type Evaluation = Awaited<ReturnType<MeshYaciProvider["evaluateTx"]>>;

const tags = {
  spend: "SPEND",
  mint: "MINT",
  certificate: "CERT",
  publish: "CERT",
  withdrawal: "REWARD",
  withdraw: "REWARD",
  reward: "REWARD",
  vote: "VOTE",
  propose: "PROPOSE",
} as const;

export class YaciProvider extends MeshYaciProvider {
  private readonly apiUrl: string;

  constructor(url: string, adminUrl?: string) {
    super(url, adminUrl);
    this.apiUrl = url.replace(/\/+$/, "");
  }

  override async fetchCostModels(epoch?: number): Promise<number[][]> {
    const parameters = await this.get(`epochs/${epoch ?? "latest"}/parameters`);
    return ["PlutusV1", "PlutusV2", "PlutusV3"].map((language) => {
      const model = parameters?.cost_models_raw?.[language];
      if (
        !Array.isArray(model) ||
        model.length === 0 ||
        !model.every((value: unknown) => Number.isSafeInteger(value))
      ) {
        throw new Error(`Yaci returned no valid cost model for ${language}`);
      }
      return model;
    });
  }

  private async postTx(endpoint: string, txHex: string, contentType: string): Promise<string> {
    const response = await fetch(`${this.apiUrl}/${endpoint}`, {
      method: "POST",
      headers: { "Content-Type": contentType },
      body: txHex,
      signal: AbortSignal.timeout(30_000),
    });
    const body = await response.text();
    if (response.status !== 200 && response.status !== 202) {
      throw new Error(`Yaci ${endpoint} failed (HTTP ${response.status}): ${body}`);
    }
    return body;
  }

  override async submitTx(txHex: string): Promise<string> {
    const body = await this.postTx("tx/submit", txHex, "text/plain");
    const hash: unknown = body.trim().startsWith('"') ? JSON.parse(body) : body.trim();
    if (typeof hash !== "string" || !/^[0-9a-fA-F]{64}$/.test(hash)) {
      throw new Error(`Yaci returned an invalid transaction hash: ${body}`);
    }
    return hash;
  }

  override async evaluateTx(txHex: string): Promise<Evaluation> {
    const body = await this.postTx("utils/txs/evaluate", txHex, "application/cbor");
    const data = JSON.parse(body);
    const result = data?.result?.EvaluationResult;
    if (!result || typeof result !== "object" || Array.isArray(result)) {
      throw new Error(`Yaci returned no evaluation budgets: ${body}`);
    }
    return Object.entries(result).map(([key, value]) => {
      const [purpose, index, extra] = key.split(":");
      const tag = tags[purpose as keyof typeof tags];
      const budget = value as { memory?: unknown; steps?: unknown } | null;
      if (
        !Object.hasOwn(tags, purpose) ||
        !/^\d+$/.test(index ?? "") ||
        !Number.isSafeInteger(Number(index)) ||
        extra !== undefined ||
        !budget ||
        typeof budget.memory !== "number" ||
        !Number.isSafeInteger(budget.memory) ||
        budget.memory < 0 ||
        typeof budget.steps !== "number" ||
        !Number.isSafeInteger(budget.steps) ||
        budget.steps < 0
      ) {
        throw new Error(`Yaci returned an invalid evaluation budget: ${key}`);
      }
      return { tag, index: Number(index), budget: { mem: budget.memory, steps: budget.steps } };
    });
  }
}

/** Slot config of a Yaci devnet, read from its genesis (for time→slot). */
export async function fetchYaciSlotConfig(indexerUrl: string) {
  const base = indexerUrl.replace(/\/+$/, "");
  const res = await fetch(`${base}/genesis`, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`Yaci genesis fetch failed: HTTP ${res.status}`);
  const genesis = (await res.json()) as {
    system_start?: number;
    slot_length?: number;
    epoch_length?: number;
  };
  const systemStart = Number(genesis.system_start);
  const slotLengthSec = Number(genesis.slot_length);
  const epochLength = Number(genesis.epoch_length);
  if (!Number.isFinite(systemStart) || !Number.isFinite(slotLengthSec)) {
    throw new Error(`Unexpected Yaci genesis: ${JSON.stringify(genesis)}`);
  }
  return {
    zeroTime: systemStart * 1000,
    zeroSlot: 0,
    slotLength: slotLengthSec * 1000,
    startEpoch: 0,
    epochLength: Number.isFinite(epochLength) ? epochLength : 432000,
  };
}
