import { tool } from "@opencode-ai/plugin";
import { callChatTool } from "../lib/rpc";

export default tool({
  description: "Delegate a game creation or modification request to the Builder Agent without waiting for it.",
  args: {
    message: tool.schema.string().min(1),
  },
  async execute(args, context) {
    return callChatTool("talk-to-build-agent", args, context);
  },
});
