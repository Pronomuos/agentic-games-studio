import { tool } from "@opencode-ai/plugin";
import { callChatTool } from "../lib/rpc";

export default tool({
  description: "Read a safe UTF-8 file from the active game's repository at its current revision without starting a sandbox.",
  args: {
    path: tool.schema.string().min(1),
  },
  async execute(args, context) {
    return callChatTool("read-project-file", args, context);
  },
});
