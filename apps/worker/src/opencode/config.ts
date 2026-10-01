import type { OpenCodeModelCost } from "@flumen/shared";

export interface WorkspaceOpenCodeConfigOptions {
  builderModelId: string;
  builderModelCost?: OpenCodeModelCost;
  visualAgentEnabled: boolean;
  visualAgentModelId: string;
  visualAgentReasoningEffort: "low" | "medium" | "high";
  visualAgentPrompt: string;
  langsmithPluginEnabled: boolean;
}

/** Pure config builder so permissions and model routing can be tested without starting OpenCode. */
export function buildWorkspaceOpenCodeConfig(
  options: WorkspaceOpenCodeConfigOptions,
): Record<string, unknown> {
  const builderModel = `openai/${options.builderModelId}`;
  const provider: Record<string, unknown> = {
    openai: {
      models: {
        [options.builderModelId]: options.builderModelCost
          ? { cost: options.builderModelCost }
          : {},
      },
    },
  };
  const agents: Record<string, unknown> = {
    build: {
      mode: "primary",
      model: builderModel,
      permission: {
        task: options.visualAgentEnabled
          ? { "*": "deny", "visual-designer": "allow" }
          : { "*": "deny" },
      },
    },
  };

  if (options.visualAgentEnabled) {
    const visualModelId = options.visualAgentModelId.replace(
      /^openrouter\//,
      "",
    );
    provider.openrouter = {
      models: { [visualModelId]: {} },
    };
    agents["visual-designer"] = {
      description:
        "Implements the visual presentation of the game in src/visual only.",
      mode: "subagent",
      hidden: true,
      model: `openrouter/${visualModelId}`,
      reasoningEffort: options.visualAgentReasoningEffort,
      prompt: options.visualAgentPrompt,
      permission: {
        "*": "deny",
        read: "allow",
        glob: "allow",
        grep: "allow",
        list: "allow",
        lsp: "allow",
        edit: {
          "*": "deny",
          "src/visual/**": "allow",
        },
        bash: "deny",
        task: "deny",
        external_directory: "deny",
        webfetch: "deny",
        websearch: "deny",
        question: "deny",
      },
    };
  }

  return {
    $schema: "https://opencode.ai/config.json",
    model: builderModel,
    provider,
    agent: agents,
    ...(options.langsmithPluginEnabled
      ? { plugin: ["@langchain/langsmith-opencode"] }
      : {}),
  };
}
