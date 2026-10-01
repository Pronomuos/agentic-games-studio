/** Resolve upstream LLM API key (OpenRouter or generic provider). */
export function resolveLlmProviderApiKey(
  env: NodeJS.ProcessEnv = process.env,
): string {
  return (
    env.LLM_PROVIDER_API_KEY?.trim() ||
    env.OPENROUTER_API_KEY?.trim() ||
    ""
  );
}

export const DEFAULT_OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";
export const DEFAULT_FIREWORKS_BASE_URL =
  "https://api.fireworks.ai/inference/v1";

export interface OpenCodeModelCost {
  /** USD per 1M non-cached input tokens. */
  input: number;
  /** USD per 1M output tokens, including reasoning. */
  output: number;
  /** USD per 1M cached input tokens. */
  cache_read?: number;
  /** USD per 1M cache-write tokens when the provider reports them separately. */
  cache_write?: number;
}

/**
 * Fireworks Standard serverless prices in USD per 1M tokens.
 * Source of truth: https://docs.fireworks.ai/serverless/pricing
 *
 * OpenCode does not receive a per-request dollar amount from Fireworks. It
 * combines provider-reported usage with these model prices to populate
 * assistant message `cost`, which Flumen persists and converts to credits.
 */
const FIREWORKS_STANDARD_MODEL_COSTS: Readonly<
  Record<string, OpenCodeModelCost>
> = {
  "deepseek-v4p1-flash": {
    input: 0.22,
    cache_read: 0.007,
    output: 0.66,
  },
  "glm-5p3-flash": {
    input: 0.15,
    cache_read: 0.03,
    output: 0.5,
  },
};

export function resolveLlmProviderBaseUrl(
  env: NodeJS.ProcessEnv = process.env,
): string {
  return (
    env.LLM_PROVIDER_BASE_URL?.trim() || DEFAULT_OPENROUTER_BASE_URL
  );
}

/** Model id for OPENAI_MODEL in OpenCode (Fireworks short ids → accounts/... path). */
export function resolveOpenAiCompatibleModelId(
  model: string,
  baseUrl: string,
): string {
  const trimmed = model.trim();
  if (!trimmed) return trimmed;
  if (
    baseUrl.includes("fireworks.ai") &&
    !trimmed.startsWith("accounts/")
  ) {
    return `accounts/fireworks/models/${trimmed}`;
  }
  return trimmed;
}

export function resolveOpenCodeModelCost(
  model: string,
  baseUrl: string,
): OpenCodeModelCost | undefined {
  if (!baseUrl.includes("fireworks.ai")) return undefined;
  const modelId = resolveOpenAiCompatibleModelId(model, baseUrl);
  const shortModelId = modelId.replace(/^accounts\/fireworks\/models\//, "");
  return FIREWORKS_STANDARD_MODEL_COSTS[shortModelId];
}
/** Platform default LLM id (override with LLM_DEFAULT_MODEL in .env). */
export const DEFAULT_LLM_MODEL = "deepseek-v4p1-flash";
/** @deprecated use DEFAULT_LLM_MODEL */
export const DEFAULT_LUNA_MODEL = DEFAULT_LLM_MODEL;
