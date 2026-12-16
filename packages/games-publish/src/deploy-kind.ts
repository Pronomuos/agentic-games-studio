// Generated from packages/shared/src/deploy-kind.ts.
const PROJECT_MANIFEST_NAMES = ["studio.json", "flumen.json"] as const;

export function findProjectManifest(paths: string[]) {
  return PROJECT_MANIFEST_NAMES.find(name => paths.includes(name));
}

/** A single project wrapper, as used by GitHub ZIP downloads. Never guess among projects. */
export function creatorArchivePrefix(paths: string[]) {
  const files = paths.filter(path => !path.endsWith("/"));
  const folder = files[0]?.split("/")[0];
  if (!folder || !files.every(path => path.startsWith(`${folder}/`))) return "";
  const prefix = `${folder}/`;
  return ["index.html", "package.json", ...PROJECT_MANIFEST_NAMES, "dist/index.html", "build/index.html", "out/index.html", "public/index.html"].some(marker => files.includes(prefix + marker)) ? prefix : "";
}

export function detectDeployKind(paths: string[], explicit?: "source" | "static", packageJson?: unknown) {
  if (explicit) return explicit;
  const prefix = creatorArchivePrefix(paths);
  const normalized = paths.map((path) => path.slice(prefix.length).replace(/^\/+/, ""));
  if (findProjectManifest(normalized)) return "source";
  if (normalized.includes("package.json")) {
    if (packageJson === undefined) return "source"; // Metadata-only legacy callers cannot infer scripts.
    if (!packageJson || typeof packageJson !== "object" || Array.isArray(packageJson)) throw new Error("invalid_package_json");
    const script = (packageJson as { scripts?: { build?: unknown } }).scripts?.build;
    if (typeof script === "string" && script.trim() || detectFramework(normalized, packageJson) !== "custom") return "source";
    if (normalized.includes("index.html") || staticOutputDirectory(normalized) !== null) return "static";
    return "source";
  }
  if (normalized.includes("index.html")) return "static";
  if (staticOutputDirectory(normalized) !== null) return "static";
  throw new Error("Could not detect deploy kind: include package.json or studio.json (source), or index.html (static), or pass artifact explicitly");
}
import { detectFramework } from "./build-plan.js";

export function staticOutputDirectory(paths: string[]) {
  if (paths.includes("index.html")) return ".";
  const outputs = ["dist", "build", "out", "public"].filter(name => paths.includes(`${name}/index.html`));
  if (outputs.length > 1) throw new Error("ambiguous_static_output");
  return outputs[0] ?? null;
}
