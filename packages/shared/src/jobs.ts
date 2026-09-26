export interface AgentJobPayload {
  runId: string;
  gameId: string;
  userId: string;
  prompt: string;
  isNewGame: boolean;
  telegramChatId?: number;
  agentInstanceId?: string;
}

export interface ChatAgentJobPayload {
  runId: string;
  agentInstanceId: string;
}
