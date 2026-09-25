export type StartAppMode =
  | { type: "catalog" }
  | { type: "game"; gameId: string; preview: boolean }
  | { type: "invite"; gameId: string; inviteId: string };

export function parseStartAppParam(param: string | undefined): StartAppMode {
  if (!param || param === "catalog") {
    return { type: "catalog" };
  }

  const inviteMatch = /^(game_[a-f0-9]+)_invite_([a-f0-9]+)$/.exec(param);
  if (inviteMatch) {
    return {
      type: "invite",
      gameId: inviteMatch[1]!,
      inviteId: inviteMatch[2]!,
    };
  }

  const previewMatch = /^(game_[a-f0-9]+)_preview$/.exec(param);
  if (previewMatch) {
    return { type: "game", gameId: previewMatch[1]!, preview: true };
  }

  const gameMatch = /^(game_[a-f0-9]+)$/.exec(param);
  if (gameMatch) {
    return { type: "game", gameId: gameMatch[1]!, preview: false };
  }

  return { type: "catalog" };
}
