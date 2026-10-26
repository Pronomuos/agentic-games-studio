import { and, eq } from "drizzle-orm";
import { games, runtimeServices, runtimeVersions, type PlatformDb } from "@flumen/platform-db";
import { decryptRuntimeSecrets, redactRuntimeLog } from "../runtime-secrets.js";

function scrub(value: string) {
  return value.replace(/Bearer\s+[A-Za-z0-9._~+\/-]+/gi, "Bearer [REDACTED]")
    .replace(/(\/draft-preview\/)[^/\s"']+/g, "$1[REDACTED]")
    .replace(/([?&](?:token|signature|X-Amz-[^=\s]+)=)[^&\s"']+/gi, "$1[REDACTED]");
}
export async function readGameLogs(db: PlatformDb, ownerId: string, gameId: string, type: "build" | "runtime", lines = 200) {
  const game = await db.query.games.findFirst({ where: and(eq(games.id, gameId), eq(games.ownerId, ownerId)) });
  if (!game) throw new Error("game_not_found");
  let text = game.publishBuildLog ?? "", updatedAt = game.publishUpdatedAt, versionId: string | null = null;
  if (type === "runtime") {
    const service = await db.query.runtimeServices.findFirst({ where: eq(runtimeServices.gameId, gameId) });
    const version = service?.activeVersionId ? await db.query.runtimeVersions.findFirst({ where: eq(runtimeVersions.id, service.activeVersionId) }) : null;
    const secrets = service?.encryptedSecrets ? decryptRuntimeSecrets(gameId, service.encryptedSecrets) : {};
    text = redactRuntimeLog(version?.logs ?? "", secrets); updatedAt = version?.reportedAt ?? null; versionId = version?.id ?? null;
  }
  const cleaned = scrub(text.slice(-32_768));
  const all = cleaned ? cleaned.split("\n") : [];
  return { gameId, type, generation: game.publishGeneration, versionId, text: all.slice(-Math.max(1, Math.min(1000, lines))).join("\n"),
    truncated: text.length >= 32_768 || all.length > lines, retainedCharacters: 32_768, updatedAt, progress: type === "build" ? game.publishProgress : null };
}
