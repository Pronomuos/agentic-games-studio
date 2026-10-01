import { tool } from "@opencode-ai/plugin";
import { callChatTool } from "../lib/rpc";

export default tool({
  description: "Read a safe UTF-8 file from a specific game's repository at its current revision without starting a sandbox.",
  args: {
    game_id: tool.schema.string().min(1),
    path: tool.schema.string().min(1),
  },
  async execute(args, context) {
    return callChatTool("read-project-file", args, context);
  },
});
