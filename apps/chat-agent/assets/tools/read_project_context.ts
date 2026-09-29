import { tool } from "@opencode-ai/plugin";
import { callChatTool } from "../lib/rpc";

export default tool({
  description: "Read the current game's summary, mechanics, release, preview and known issues.",
  args: {},
  async execute(args, context) {
    return callChatTool("read-project-context", args, context);
  },
});
