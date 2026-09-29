import { tool } from "@opencode-ai/plugin";
import { callChatTool } from "../lib/rpc";

export default tool({
  description: "List files in the active game's repository at its current revision without starting a sandbox.",
  args: {
    path: tool.schema.string().optional(),
  },
  async execute(args, context) {
    return callChatTool("list-project-files", args, context);
  },
});
