import { tool } from "@opencode-ai/plugin";
import { callChatTool } from "../lib/rpc";

export default tool({
  description: "Start a game creation or modification without waiting. The message must be a detailed, self-contained game-design and implementation plan with an ordered implementation sequence, concrete file paths and responsibilities, integration points, invariants, and observable acceptance criteria—not a raw user quote.",
  args: {
    message: tool.schema.string().min(1),
  },
  async execute(args, context) {
    return callChatTool("talk-to-build-agent", args, context);
  },
});
