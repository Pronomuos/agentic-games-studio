import { games } from "@flumen/platform-db";
import { externalPublishStatus } from "@flumen/shared";

export function publishFields(game: typeof games.$inferSelect) {
  return {
    status: externalPublishStatus(game.publishStatus),
    requestKey: game.publishRequestKey,
    errorCode: game.publishErrorCode,
    errorMessage: game.publishErrorMessage,
    buildLog: game.publishBuildLog,
    startedAt: game.publishStartedAt,
    updatedAt: game.publishUpdatedAt,
  };
}

export function gameDto(game: typeof games.$inferSelect) {
  return {
    id: game.id,
    title: game.title,
    slug: game.slug,
    description: game.description,
    category: game.category,
    tags: game.tags,
    engine: game.engine,
    visibility: game.visibility,
    thumbnailUrl: game.thumbnailUrl,
    artifactUrl: game.artifactUrl,
    publishedAt: game.publishedAt,
    publish: publishFields(game),
  };
}
