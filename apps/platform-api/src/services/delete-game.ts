import { deleteOwnedGame, type PlatformDb } from "@flumen/platform-db";
import { collectGameStorageCleanupPrefixes } from "../publish-state.js";

export { collectGameStorageCleanupPrefixes };

export async function deleteGameForOwner(db: PlatformDb, ownerId: string, gameId: string) {
  return await deleteOwnedGame(db, ownerId, gameId) ? { deleted: true as const } : null;
}
