import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { resolveOpenCodeModelCost } from "../packages/shared/src/index.js";
import { buildWorkspaceOpenCodeConfig } from "../apps/worker/src/opencode/config.js";
import { buildOpenCodePromptPayload } from "../apps/worker/src/opencode/prompt.js";

const repoRoot = join(fileURLToPath(import.meta.url), "..", "..");

test("supplies OpenCode with Fireworks DeepSeek V4.1 Flash Standard pricing", () => {
  const expected = {
    input: 0.22,
    cache_read: 0.007,
    output: 0.66,
  };
  assert.deepEqual(
    resolveOpenCodeModelCost(
      "deepseek-v4p1-flash",
      "https://api.fireworks.ai/inference/v1",
    ),
    expected,
  );
  assert.deepEqual(
    resolveOpenCodeModelCost(
      "accounts/fireworks/models/deepseek-v4p1-flash",
      "https://api.fireworks.ai/inference/v1",
    ),
    expected,
  );
  assert.equal(
    resolveOpenCodeModelCost(
      "deepseek-v4p1-flash",
      "https://openrouter.ai/api/v1",
    ),
    undefined,
  );
});

test("Chat uses its configured OpenRouter model while Builder injects Fireworks cost metadata", () => {
  const chatWorkspace = readFileSync(
    join(repoRoot, "apps/chat-agent/src/workspace.ts"),
    "utf8",
  );
  const builderOpenCode = readFileSync(
    join(repoRoot, "apps/worker/src/opencode/client.ts"),
    "utf8",
  );
  assert.match(chatWorkspace, /openrouter\/\$\{env\.llmDefaultModel\}/);
  assert.match(chatWorkspace, /mode: "primary"/);
  assert.match(builderOpenCode, /resolveOpenCodeModelCost/);
  assert.match(builderOpenCode, /builderModelCost: modelCost/);
});

test("visual agent is absent and uncallable while its explicit flag is disabled", () => {
  const config = buildWorkspaceOpenCodeConfig({
    builderModelId: "accounts/fireworks/models/deepseek-v4p1-flash",
    visualAgentEnabled: false,
    visualAgentModelId: "openai/gpt-6.1-sol",
    visualAgentReasoningEffort: "medium",
    visualAgentPrompt: "visual prompt",
    langsmithPluginEnabled: false,
  }) as any;

  assert.deepEqual(config.agent.build.permission.task, { "*": "deny" });
  assert.equal(config.agent["visual-designer"], undefined);
  assert.equal(config.provider.openrouter, undefined);
});

test("visual agent uses the configured model and may edit only src/visual when enabled", () => {
  const config = buildWorkspaceOpenCodeConfig({
    builderModelId: "accounts/fireworks/models/deepseek-v4p1-flash",
    visualAgentEnabled: true,
    visualAgentModelId: "openai/gpt-6.1-sol",
    visualAgentReasoningEffort: "medium",
    visualAgentPrompt: "visual prompt",
    langsmithPluginEnabled: true,
  }) as any;
  const visual = config.agent["visual-designer"];

  assert.equal(
    config.agent.build.model,
    "openai/accounts/fireworks/models/deepseek-v4p1-flash",
  );
  assert.deepEqual(config.agent.build.permission.task, {
    "*": "deny",
    "visual-designer": "allow",
  });
  assert.equal(visual.model, "openrouter/openai/gpt-6.1-sol");
  assert.equal(visual.reasoningEffort, "medium");
  assert.deepEqual(visual.permission.edit, {
    "*": "deny",
    "src/visual/**": "allow",
  });
  assert.equal(visual.permission.bash, "deny");
  assert.equal(visual.permission.task, "deny");
});

test("Builder prompts explicitly pin the configured Fireworks primary agent", () => {
  const payload = buildOpenCodePromptPayload(
    "implement the game",
    undefined,
    {
      agent: "build",
      model: {
        providerID: "openai",
        modelID: "accounts/fireworks/models/deepseek-v4p1-flash",
      },
    },
  );
  assert.equal(payload.agent, "build");
  assert.deepEqual(payload.model, {
    providerID: "openai",
    modelID: "accounts/fireworks/models/deepseek-v4p1-flash",
  });
});

test("Builder mirrors and bills child OpenCode sessions independently", () => {
  const runtime = readFileSync(
    join(repoRoot, "apps/worker/src/agent/runtime.ts"),
    "utf8",
  );
  assert.match(runtime, /getOpenCodeChildSessions/);
  assert.match(runtime, /opencode_child_message/);
  assert.match(runtime, /flumenAgentRole/);
  assert.match(
    runtime,
    /billingKey: `opencode:\$\{mirrored\.id\}:\$\{message\.info\.id\}`/,
  );
});

test("agent prompts are owned by their runtime apps", () => {
  const chatPrompt = readFileSync(
    join(repoRoot, "apps/chat-agent/prompts/chat-agent.md"),
    "utf8",
  );
  const builderPrompt = readFileSync(
    join(repoRoot, "apps/worker/prompts/builder.md"),
    "utf8",
  );
  const visualPrompt = readFileSync(
    join(repoRoot, "apps/worker/prompts/visual-designer.md"),
    "utf8",
  );
  const workerDockerfile = readFileSync(
    join(repoRoot, "infra/Dockerfile.worker"),
    "utf8",
  );
  const workerClient = readFileSync(
    join(repoRoot, "apps/worker/src/opencode/client.ts"),
    "utf8",
  );
  const chatWorkspace = readFileSync(
    join(repoRoot, "apps/chat-agent/src/workspace.ts"),
    "utf8",
  );
  const e2bTemplate = readFileSync(
    join(repoRoot, "infra/e2b/template.ts"),
    "utf8",
  );

  assert.match(chatPrompt, /Flumen Chat Agent/);
  assert.match(builderPrompt, /Builder rules/);
  assert.match(visualPrompt, /Visual Designer/);
  assert.match(chatWorkspace, /\.\.\/prompts/);
  assert.match(workerClient, /\.\.\/\.\.\/prompts\/builder\.md/);
  assert.match(workerClient, /\.\.\/\.\.\/prompts\/visual-designer\.md/);
  assert.match(e2bTemplate, /apps\/worker\/prompts\/builder\.md/);
  assert.doesNotMatch(workerDockerfile, /COPY infra\/e2b/);
});
