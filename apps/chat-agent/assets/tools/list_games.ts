import { tool } from "@opencode-ai/plugin";
import { callChatTool } from "../lib/rpc";

export default tool({
  description: "List this user's game projects and their internal game_ids. Use this to identify an existing game when conversation history is insufficient. Never reveal game_ids to the user.",
  args: {
    query: tool.schema.string().max(64).optional(),
  },
  async execute(args, context) {
    return callChatTool("list-games", args, context);
  },
});
