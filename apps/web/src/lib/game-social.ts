import { api } from "./api";
import { showToast } from "./toast";
import type { Comment, GameDetail } from "../types";

export function fetchGameDetail(gameId: string) {
  return api<GameDetail>(`/api/games/${gameId}`);
}

export function recordPlay(gameId: string) {
  return api<{ counted: boolean }>(`/api/games/${gameId}/plays`, { method: "POST", body: "{}" });
}

export function toggleGameLike(gameId: string, liked: boolean) {
  return api<{ liked: boolean; likeCount: number }>(`/api/games/${gameId}/like`, {
    method: liked ? "DELETE" : "PUT",
    body: "{}",
  });
}

export function toggleCreatorFollow(creatorId: string, following: boolean) {
  return api<{ following: boolean }>(`/api/creators/${creatorId}/follow`, {
    method: following ? "DELETE" : "PUT",
    body: "{}",
  });
}

export function fetchComments(gameId: string, sort: string) {
  return api<Comment[]>(`/api/games/${gameId}/comments?sort=${sort}`);
}

export function postComment(gameId: string, body: string, parentId?: string, clientRequestId: string = crypto.randomUUID()) {
  return api(`/api/games/${gameId}/comments`, {
    method: "POST",
    body: JSON.stringify({ body, clientRequestId, ...(parentId ? { parentId } : {}) }),
  });
}

export function toggleCommentLike(commentId: string, liked: boolean) {
  return api<{ liked: boolean; likeCount: number }>(`/api/comments/${commentId}/like`, { method: liked ? "DELETE" : "PUT", body: "{}" });
}

export function editComment(commentId: string, body: string) {
  return api(`/api/comments/${commentId}`, { method: "PATCH", body: JSON.stringify({ body }) });
}

export function deleteComment(commentId: string) {
  return api<{ deleted: true }>(`/api/comments/${commentId}`, { method: "DELETE" });
}

async function copyText(url: string) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(url);
    return;
  }
  const textarea = document.createElement("textarea");
  textarea.value = url;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.left = "-9999px";
  document.body.appendChild(textarea);
  textarea.select();
  const ok = document.execCommand("copy");
  textarea.remove();
  if (!ok) throw new Error("copy_failed");
}

/** Copies the game link and shows a toast (always copy-first for Share actions). */
export async function shareGame(_title: string, url: string) {
  try {
    await copyText(url);
    showToast("Link copied to clipboard");
  } catch {
    showToast("Could not copy link", "error");
  }
}

export const SAVED_GAMES_KEY = "flumen:saved-games";
export const SAVED_GAMES_CHANGED = "flumen:saved-games-changed";

export function getSavedGameIds(): string[] {
  try {
    const raw = localStorage.getItem(SAVED_GAMES_KEY);
    const ids = raw ? (JSON.parse(raw) as string[]) : [];
    return [...new Set(ids.filter(Boolean))];
  } catch {
    return [];
  }
}

/** Bookmarks the game locally and shows confirmation (API bookmark TBD). */
export function saveGame(gameId: string) {
  try {
    const ids = new Set(getSavedGameIds());
    ids.add(gameId);
    localStorage.setItem(SAVED_GAMES_KEY, JSON.stringify([...ids]));
    window.dispatchEvent(new Event(SAVED_GAMES_CHANGED));
    showToast("Saved");
  } catch {
    showToast("Could not save", "error");
  }
}
