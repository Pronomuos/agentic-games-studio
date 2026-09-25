import { env } from "../env.js";

/** Game source root inside E2B (opencode template: /home/user/workspace). */
export function sandboxWorkspace(): string {
  return env.sandboxWorkspaceDir.replace(/\/$/, "");
}

/** Preinstalled Phaser/PlayCanvas templates in the sandbox image. */
export function sandboxTemplateRoot(): string {
  return env.sandboxTemplateDir.replace(/\/$/, "");
}
