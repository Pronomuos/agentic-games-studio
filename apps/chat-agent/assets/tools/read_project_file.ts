import { tool } from "@opencode-ai/plugin";
import { callChatTool } from "../rpc";

export default tool({
  description: "Read a file through the future repository service. Currently returns a capability status.",
  args: {
    path: tool.schema.string().min(1),
  },
  async execute(args, context) {
    return callChatTool("read-project-file", args, context);
  },
});
