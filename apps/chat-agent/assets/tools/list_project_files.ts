import { tool } from "@opencode-ai/plugin";
import { callChatTool } from "../lib/rpc";

export default tool({
  description: "List files in a specific game's repository at its current revision without starting a sandbox.",
  args: {
    game_id: tool.schema.string().min(1),
    path: tool.schema.string().optional(),
  },
  async execute(args, context) {
    return callChatTool("list-project-files", args, context);
  },
});
