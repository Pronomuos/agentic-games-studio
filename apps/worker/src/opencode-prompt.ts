/** User prompt only — OpenCode reads AGENTS.md and its own agent rules from the workspace. */
export function buildOpenCodePromptPayload(prompt: string) {
  return {
    parts: [{ type: "text", text: prompt }],
    noReply: false,
  };
}

export function openCodeMessageBodyVariants(
  prompt: string,
): Record<string, unknown>[] {
  return [buildOpenCodePromptPayload(prompt)];
}
