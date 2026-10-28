/** Public contract for browser games with a separately hosted Node.js server. */
export type RuntimeServerSettings = {
  rootDirectory: string;
  installCommand?: string;
  buildCommand?: string;
  startCommand: string;
  healthPath: string;
};
export type GameProjectManifest = {
  version: 1;
  client: { rootDirectory: string; framework?: string; installCommand?: string; buildCommand?: string; outputDirectory?: string };
  server: RuntimeServerSettings;
};
export type RuntimeState = "stopped" | "starting" | "running" | "stopping" | "failed";

export function projectPath(value: unknown, fallback: string): string {
  const path = value === undefined ? fallback : value;
  if (typeof path !== "string" || path.length > 200 || !/^[A-Za-z0-9_./-]+$/.test(path) || path.includes("\\") || path.startsWith("/") || path.split("/").some(p => p === ".." || p.startsWith(".")) && path !== "." || /[\x00-\x1f:]/.test(path)) {
    throw new Error("invalid_project_path");
  }
  return path || ".";
}
function command(value: unknown, fallback?: string): string | undefined {
  if (value === undefined) return fallback;
  if (typeof value !== "string" || !value.trim() || value.length > 2000 || value.includes("\0")) throw new Error("invalid_project_command");
  return value;
}
export function parseGameManifest(value: unknown): GameProjectManifest {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("invalid_flumen_manifest");
  const manifest = value as Record<string, unknown>;
  if (manifest.version !== 1) throw new Error("unsupported_flumen_manifest_version");
  const client = manifest.client as Record<string, unknown> | undefined;
  const server = manifest.server as Record<string, unknown> | undefined;
  if (!client || !server || typeof client !== "object" || typeof server !== "object") throw new Error("client_and_server_required");
  const healthPath = server.healthPath ?? "/health";
  if (client.framework !== undefined && (typeof client.framework !== "string" || !client.framework.trim() || client.framework.length > 80)) throw new Error("unsupported_framework");
  if (typeof healthPath !== "string" || !/^\/[a-zA-Z0-9/_-]*$/.test(healthPath) || healthPath.length > 200) throw new Error("invalid_health_path");
  return {
    version: 1,
    client: { rootDirectory: projectPath(client.rootDirectory, "client"), framework: client.framework as string | undefined, outputDirectory: client.outputDirectory === undefined ? undefined : projectPath(client.outputDirectory, "dist"), installCommand: command(client.installCommand), buildCommand: command(client.buildCommand) },
    server: { rootDirectory: projectPath(server.rootDirectory, "server"), installCommand: command(server.installCommand), buildCommand: command(server.buildCommand), startCommand: command(server.startCommand, "npm start")!, healthPath },
  };
}
export function runtimeProfile() {
  return { cpu: 0.5, memoryMiB: 512, pids: 128, temporaryMiB: 64, connections: 64, idleMs: 15 * 60_000 } as const;
}
