/** Placeholder until the owner sets a title at publish time. */
export const DRAFT_GAME_TITLE = "Untitled";

export const GAME_TITLE_MAX_LENGTH = 64;

/** Returns normalized title or null if empty after trim. */
export function normalizeGameTitle(text: string): string | null {
  const normalized = text.trim().slice(0, GAME_TITLE_MAX_LENGTH);
  return normalized.length > 0 ? normalized : null;
}
