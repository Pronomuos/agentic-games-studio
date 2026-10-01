/** Minimal OpenCode context needed by the local tool gateway. */
interface ToolContext {
  sessionID: string;
  messageID: string;
  callID?: string;
}

export async function callChatTool(
  name: string,
  args: unknown,
  context: ToolContext,
) {
  const baseUrl = process.env.CHAT_TOOL_URL ?? "http://127.0.0.1:4010";
  const response = await fetch(`${baseUrl}/tools/${name}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${process.env.CHAT_TOOL_TOKEN ?? ""}`,
    },
    body: JSON.stringify({
      sessionId: context.sessionID,
      messageId: context.messageID,
      toolCallId: context.callID,
      args,
    }),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(text);
  return text;
}
