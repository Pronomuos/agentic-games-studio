/** User prompt only — OpenCode reads AGENTS.md and its own agent rules from the workspace. */
export interface OpenCodePromptTraceContext {
  name: string;
  tags: string[];
  metadata: Record<string, unknown>;
}

export interface OpenCodeAgentSelection {
  agent: string;
  model: {
    providerID: string;
    modelID: string;
  };
}

export function buildOpenCodePromptPayload(
  prompt: string,
  traceContext?: OpenCodePromptTraceContext,
  selection?: OpenCodeAgentSelection,
) {
  return {
    ...(selection ?? {}),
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
  traceContext?: OpenCodePromptTraceContext,
  selection?: OpenCodeAgentSelection,
): Record<string, unknown>[] {
  return [buildOpenCodePromptPayload(prompt, traceContext, selection)];
}
