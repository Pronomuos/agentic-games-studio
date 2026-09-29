import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  resolveOpenAiCompatibleModelId,
  resolveOpenCodeModelCost,
} from "@flumen/shared";
import { env } from "./env.js";

const assetsDir = join(dirname(fileURLToPath(import.meta.url)), "../assets");
const toolFiles = [
  "send_message.ts",
  "talk_to_build_agent.ts",
  "wait.ts",
  "read_project_context.ts",
  "list_project_files.ts",
  "read_project_file.ts",
];

export function prepareChatWorkspace() {
  const fullModelId = resolveOpenAiCompatibleModelId(
    env.llmDefaultModel,
    env.llmProviderBaseUrl,
  );
  const modelCost = resolveOpenCodeModelCost(
    env.llmDefaultModel,
    env.llmProviderBaseUrl,
  );
  const toolsDir = join(env.workspaceDir, ".opencode", "tools");
  const libDir = join(env.workspaceDir, ".opencode", "lib");
  mkdirSync(env.opencodeDataDir, { recursive: true });
  mkdirSync(env.opencodeConfigDir, { recursive: true });
  mkdirSync(env.opencodeStateDir, { recursive: true });
  mkdirSync(env.opencodeCacheDir, { recursive: true });
  mkdirSync(toolsDir, { recursive: true });
  mkdirSync(libDir, { recursive: true });
  copyFileSync(join(assetsDir, "AGENTS.md"), join(env.workspaceDir, "AGENTS.md"));
  copyFileSync(
    join(assetsDir, "rpc.ts"),
    join(libDir, "rpc.ts"),
  );
  for (const file of toolFiles) {
    copyFileSync(
      join(assetsDir, "tools", file),
      join(toolsDir, file),
    );
  }
  writeFileSync(
    join(env.workspaceDir, "opencode.json"),
    `${JSON.stringify(
      {
        $schema: "https://opencode.ai/config.json",
        model: `openai/${fullModelId}`,
        ...(env.langsmithTracing && env.langsmithApiKey
          ? { plugin: [import.meta.resolve("@langchain/langsmith-opencode")] }
          : {}),
        provider: {
          openai: {
            models: {
              [fullModelId]: modelCost ? { cost: modelCost } : {},
            },
          },
        },
        permission: {
          "*": "deny",
          send_message: "allow",
          talk_to_build_agent: "allow",
          wait: "allow",
          read_project_context: "allow",
          list_project_files: "allow",
          read_project_file: "allow",
        },
      },
      null,
      2,
    )}\n`,
  );
  writeFileSync(
    join(env.workspaceDir, ".opencode", "langsmith.json"),
    `${JSON.stringify(
      {
        enabled: Boolean(env.langsmithTracing && env.langsmithApiKey),
        project: env.langsmithProject,
        redact: true,
        metadata: {
          platform: "flumen-games",
          agent_kind: "chat",
          service: "chat-agent",
          environment: env.nodeEnv,
        },
      },
      null,
      2,
    )}\n`,
  );
}
