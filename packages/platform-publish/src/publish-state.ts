export const ACTIVE_PUBLISH_STATUSES = new Set(["uploading", "building", "validating", "ready"]);

export function shouldReuseActivePublish(
  current: { publishRequestKey: string | null; publishStatus: string },
  requestKey: string,
) {
  return current.publishRequestKey === requestKey && ACTIVE_PUBLISH_STATUSES.has(current.publishStatus);
}

export function isCurrentGeneration(
  game: { publishGeneration: number } | null | undefined,
  generation: number,
) {
  return game != null && game.publishGeneration === generation;
}

export function gameArtifactPrefix(gameId: string, generation: number) {
  return `games/${gameId}/${generation}`;
}

export function collectGameStorageCleanupPrefixes(game: {
  id: string;
  publishGeneration: number;
  artifactPrefix: string | null;
}) {
  const prefixes = new Set<string>();
  for (let generation = 1; generation <= game.publishGeneration; generation += 1) {
    prefixes.add(gameArtifactPrefix(game.id, generation));
  }
  if (game.artifactPrefix) prefixes.add(game.artifactPrefix);
  prefixes.add(`thumbnails/${game.id}`);
  prefixes.add(`uploads/${game.id}`);
  prefixes.add(`drafts/${game.id}`);
  prefixes.add(`previews/${game.id}`);
  return [...prefixes];
}

export function isManagedArtifactPrefix(prefix: string) {
  return /^games\/game_[a-f0-9]+\/\d+$/.test(prefix);
}

export function failedPublishFields() {
  return {
    publishStatus: "failed" as const,
    artifactUrl: undefined,
    artifactPrefix: undefined,
    visibility: undefined,
  };
}
