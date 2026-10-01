import { tool } from "@opencode-ai/plugin";
import { callChatTool } from "../lib/rpc";

export default tool({
  description: "Create one new game for the user_message Inbox item identified by source_message_id. Use that item's id from the current activation, even on retry. Returns the internal game_id for project and implementation tools. Never reveal either ID to the user.",
  args: {
    title: tool.schema.string().min(1).max(64),
    source_message_id: tool.schema.string().min(1),
  },
  async execute(args, context) {
    return callChatTool("create-game", args, context);
  },
});
