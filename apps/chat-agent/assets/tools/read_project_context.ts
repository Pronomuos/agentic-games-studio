import { tool } from "@opencode-ai/plugin";
import { callChatTool } from "../rpc";

export default tool({
  description: "Read the current game's summary, mechanics, release, preview and known issues.",
  args: {},
  async execute(args, context) {
    return callChatTool("read-project-context", args, context);
  },
});
