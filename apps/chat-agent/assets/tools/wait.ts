import { tool } from "@opencode-ai/plugin";
import { callChatTool } from "../lib/rpc";

export default tool({
  description: "Suspend this Chat Agent until a new inbox event arrives. Call this as the final action.",
  args: {
    reason: tool.schema.string().optional(),
  },
  async execute(args, context) {
    return callChatTool("wait", args, context);
  },
});
