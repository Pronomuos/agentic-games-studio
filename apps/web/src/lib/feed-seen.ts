const STORAGE_KEY = "flumen-play-feed-seen";
const MAX_SEEN = 500;

function read(): string[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((id): id is string => typeof id === "string" && id.length > 0);
  } catch {
    return [];
  }
}

function write(ids: string[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(ids.slice(-MAX_SEEN)));
  } catch {
    /* quota / private mode */
  }
}

/** Game ids already shown in Play feed (persisted across reloads). */
export function getPlayFeedSeenIds(): string[] {
  return read();
}

export function addPlayFeedSeenIds(ids: string[]) {
  if (!ids.length) return;
  const next = read();
  const set = new Set(next);
  for (const id of ids) set.add(id);
  write([...set]);
}

export function clearPlayFeedSeenIds() {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* ignore */
  }
}
