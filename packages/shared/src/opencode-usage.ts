export interface NormalizedOpenCodeUsage {
  provider: string;
  model: string;
  providerRequestId: string | null;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  costUsd: number;
  credits: number;
}

function finiteNumber(value: unknown): number {
  const number = typeof value === "number" ? value : Number(value ?? 0);
  return Number.isFinite(number) && number >= 0 ? number : 0;
}

export function normalizeOpenCodeUsage(
  info: Record<string, unknown>,
  usdPerCredit: number,
): NormalizedOpenCodeUsage | null {
  const tokens = (info.tokens ?? {}) as Record<string, unknown>;
  const cache = (tokens.cache ?? {}) as Record<string, unknown>;
  const costUsd = finiteNumber(info.cost);
  const inputTokens = finiteNumber(tokens.input);
  const outputTokens = finiteNumber(tokens.output);
  const cacheReadTokens = finiteNumber(cache.read ?? tokens.cacheRead);
  const cacheWriteTokens = finiteNumber(cache.write ?? tokens.cacheWrite);
  if (costUsd === 0 && inputTokens + outputTokens + cacheReadTokens + cacheWriteTokens === 0) {
    return null;
  }
  const safeUsdPerCredit = usdPerCredit > 0 ? usdPerCredit : 0.01;
  return {
    provider: String(info.providerID ?? info.provider ?? "unknown"),
    model: String(info.modelID ?? info.model ?? "unknown"),
    providerRequestId:
      typeof info.providerRequestId === "string"
        ? info.providerRequestId
        : typeof info.requestID === "string"
          ? info.requestID
          : null,
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    costUsd,
    credits: costUsd > 0 ? Math.max(1, Math.ceil(costUsd / safeUsdPerCredit)) : 0,
  };
}
