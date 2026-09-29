import { tool } from "@opencode-ai/plugin";
import { callChatTool } from "../lib/rpc";

export default tool({
  description: "Send a Telegram message to the user. Delivery is durable and idempotent.",
  args: {
    text: tool.schema.string().min(1),
    reply_markup: tool.schema.any().optional(),
  },
  async execute(args, context) {
    return callChatTool("send-message", args, context);
  },
});
