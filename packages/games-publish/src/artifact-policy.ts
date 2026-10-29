// Generated from packages/shared/src/creator-artifact-path.ts; edit the canonical policy.
/** Dot-path segments allowed in creator source/static uploads (not secrets). */
const ALLOWED_DOT_SEGMENTS = new Set([
  ".github",
  ".gitattributes",
  ".jshintrc",
  ".jshintignore",
  ".placeholder",
  ".gitignore",
  ".dockerignore",
  ".editorconfig",
  ".prettierignore",
  ".eslintignore",
  ".npmignore",
  // Accepted as project input; the worker omits Apache configuration from web artifacts.
  ".htaccess",
]);

/** Returns true when a single path segment must not appear in creator uploads. */
export function forbiddenCreatorArtifactSegment(name: string): boolean {
  const lower = name.toLowerCase();
  if (lower === "node_modules") return true;
  if (/^(?:credentials|service-account)(?:[-_.]|$)/.test(lower)) return true;
  if (/\.(?:pem|key|p12|pfx)$/.test(lower)) return true;
  if (lower === "id_rsa" || lower === "id_ed25519") return true;
  if (!lower.startsWith(".")) return false;
  if (ALLOWED_DOT_SEGMENTS.has(lower)) return false;
  if (lower === ".env" || lower.startsWith(".env.")) return true;
  if (lower === ".git" || lower === ".ssh" || lower === ".aws" || lower === ".npmrc") return true;
  return true;
}
