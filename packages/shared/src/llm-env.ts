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
/** Platform default LLM id (override with LLM_DEFAULT_MODEL in .env). */
export const DEFAULT_LLM_MODEL = "google/gemini-3.8-flash";
/** @deprecated use DEFAULT_LLM_MODEL */
export const DEFAULT_LUNA_MODEL = DEFAULT_LLM_MODEL;
