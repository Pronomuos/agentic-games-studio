export function miniAppPlayUrl(
  botUsername: string,
  startParam: string,
): string {
  const user = botUsername.replace(/^@/, "");
  return `https://t.me/${user}/app?startapp=${encodeURIComponent(startParam)}`;
}

export function botDeepLink(botUsername: string, start?: string): string {
  const user = botUsername.replace(/^@/, "");
  if (start) {
    return `https://t.me/${user}?start=${encodeURIComponent(start)}`;
  }
  return `https://t.me/${user}`;
}

export function gameLiveStartParam(gameId: string): string {
  return gameId;
}

export function gamePreviewStartParam(gameId: string): string {
  return `${gameId}_preview`;
}

export function gameInviteStartParam(gameId: string, inviteId: string): string {
  return `${gameId}_invite_${inviteId}`;
}
