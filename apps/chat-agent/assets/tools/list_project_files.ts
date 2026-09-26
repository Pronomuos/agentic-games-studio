import { tool } from "@opencode-ai/plugin";
import { callChatTool } from "../rpc";

export default tool({
  description: "List files in the future repository service. Currently returns a capability status.",
  args: {
    path: tool.schema.string().optional(),
  },
  async execute(args, context) {
    return callChatTool("list-project-files", args, context);
  },
});
