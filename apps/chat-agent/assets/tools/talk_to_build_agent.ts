import { tool } from "@opencode-ai/plugin";
import { callChatTool } from "../lib/rpc";

export default tool({
  description: "Start implementation for exactly one existing game without waiting. The message must be a detailed, self-contained game-design and implementation plan with an ordered implementation sequence, concrete file paths and responsibilities, integration points, invariants, and observable acceptance criteria—not a raw user quote. Never reuse a game_id for a different game.",
  args: {
    game_id: tool.schema.string().min(1),
    message: tool.schema.string().min(1),
  },
  async execute(args, context) {
    return callChatTool("talk-to-build-agent", args, context);
  },
});
