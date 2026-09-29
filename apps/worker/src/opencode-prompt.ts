/** User prompt only — OpenCode reads AGENTS.md and its own agent rules from the workspace. */
export interface OpenCodePromptTraceContext {
  name: string;
  tags: string[];
  metadata: Record<string, unknown>;
}

export function buildOpenCodePromptPayload(
  prompt: string,
  traceContext?: OpenCodePromptTraceContext,
) {
  return {
    parts: [{
      type: "text",
      text: prompt,
      ...(traceContext
        ? { metadata: { flumen_trace: traceContext } }
        : {}),
    }],
    noReply: false,
  };
}

export function openCodeMessageBodyVariants(
  prompt: string,
): Record<string, unknown>[] {
  return [buildOpenCodePromptPayload(prompt)];
}
