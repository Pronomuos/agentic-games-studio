export function releaseArtifactPrefix(releaseId: string): string {
  return `releases/${releaseId}`;
}

/** R2/local object key for persisted game source workspace between agent runs. */
export function gameWorkspaceArchiveKey(gameId: string): string {
  return `sources/${gameId}/workspace.tar.gz`;
}

/** Private object key for the latest portable OpenCode Builder session export. */
export function builderSessionExportKey(gameId: string): string {
  return `sessions/${gameId}/builder-session.json`;
}

export function releaseArtifactUrl(
  publicBase: string,
  releaseId: string,
): string {
  const base = publicBase.replace(/\/$/, "");
  if (base.endsWith("/static/releases")) {
    return `${base}/${releaseId}/index.html`;
  }
  return `${base}/${releaseArtifactPrefix(releaseId)}/index.html`;
}

export function gameOriginUrl(gameId: string, baseDomain: string): string {
  return `https://g-${gameId}.${baseDomain}`;
}
