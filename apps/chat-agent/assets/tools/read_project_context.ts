import { tool } from "@opencode-ai/plugin";
import { callChatTool } from "../lib/rpc";

export default tool({
  description: "Read one game's summary, mechanics, release, preview and known issues using its internal game_id.",
  args: {
    game_id: tool.schema.string().min(1),
  },
  async execute(args, context) {
    return callChatTool("read-project-context", args, context);
  },
});
