import { Sandbox } from "@e2b/code-interpreter";
import { env } from "../env.js";
import { sandboxWorkspace } from "./paths.js";

export interface SandboxSession {
  sandboxId: string;
  sandbox: Sandbox;
}

const localSessions = new Map<string, SandboxSession>();

function isStaleSandboxError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return (
    /doesn't exist|do not have access|not found/i.test(msg) ||
    msg.includes("404")
  );
}

async function applySandboxTimeout(sandbox: Sandbox): Promise<void> {
  await sandbox.setTimeout(env.e2bSandboxTimeoutMs);
}

async function createSandbox(gameId: string): Promise<Sandbox> {
  const sandbox = await Sandbox.create(env.e2bTemplateId, {
    apiKey: env.e2bApiKey,
    metadata: { gameId },
    timeoutMs: env.e2bSandboxTimeoutMs,
  });
  return sandbox;
}

/** Extend VM TTL before long OpenCode / build steps (E2B default is only 5 minutes). */
export async function extendSandboxLifetime(
  session: SandboxSession,
): Promise<void> {
  await applySandboxTimeout(session.sandbox);
}

/** New E2B VM for one agent run (no resume). Caller must kill when the run ends. */
export async function createRunSandbox(gameId: string): Promise<SandboxSession> {
  localSessions.delete(gameId);
  return ensureSandbox(gameId, null);
}

export async function ensureSandbox(
  gameId: string,
  existingSandboxId?: string | null,
): Promise<SandboxSession> {
  const cached = localSessions.get(gameId);
  if (cached) {
    return cached;
  }

  if (!env.e2bApiKey) {
    throw new Error(
      "E2B_API_KEY not set — configure sandbox or use local dev shim",
    );
  }

  let sandbox: Sandbox;
  const resumeId = existingSandboxId?.trim();
  if (resumeId) {
    try {
      sandbox = await Sandbox.connect(resumeId, {
        apiKey: env.e2bApiKey,
      });
    } catch (err) {
      if (!isStaleSandboxError(err)) {
        throw err;
      }
      console.warn(
        `[e2b] sandbox ${resumeId} unavailable for game ${gameId}, creating new`,
      );
      sandbox = await createSandbox(gameId);
    }
  } else {
    sandbox = await createSandbox(gameId);
  }

  await applySandboxTimeout(sandbox);

  const session: SandboxSession = {
    sandboxId: sandbox.sandboxId,
    sandbox,
  };
  localSessions.set(gameId, session);
  return session;
}

export async function pauseSandbox(
  gameId: string,
  sandboxId?: string | null,
): Promise<void> {
  const session = localSessions.get(gameId);
  const id = sandboxId?.trim();
  // A previous run may still be cleaning up after it released the agent lease.
  // Never let it kill a newer run's cached sandbox just because both belong to
  // the same game: only the exact sandbox requested by the caller is eligible.
  if (session && (!id || session.sandboxId === id)) {
    try {
      await session.sandbox.kill();
    } finally {
      if (localSessions.get(gameId)?.sandboxId === session.sandboxId) {
        localSessions.delete(gameId);
      }
    }
    return;
  }
  if (!id || !env.e2bApiKey) return;
  try {
    const sandbox = await Sandbox.connect(id, { apiKey: env.e2bApiKey });
    await sandbox.kill();
  } catch {
    /* already stopped */
  }
}

function commandResultFromError(err: unknown): {
  stdout: string;
  stderr: string;
  exitCode: number;
} | null {
  if (typeof err !== "object" || err === null || !("exitCode" in err)) {
    return null;
  }
  const e = err as {
    exitCode: number;
    stdout?: string;
    stderr?: string;
    result?: { stdout?: string; stderr?: string; exitCode?: number };
  };
  const exitCode = e.exitCode ?? e.result?.exitCode ?? 1;
  return {
    stdout: e.stdout ?? e.result?.stdout ?? "",
    stderr: e.stderr ?? e.result?.stderr ?? "",
    exitCode,
  };
}

/** Start a long-running process without waiting for it to exit (e.g. opencode serve). */
export async function runCommandDetached(
  session: SandboxSession,
  command: string,
): Promise<void> {
  await session.sandbox.commands.run(command, {
    background: true,
    timeoutMs: 0,
  });
}

/** Runs a shell command; non-zero exit codes are returned, not thrown (E2B throws by default). */
export async function runCommand(
  session: SandboxSession,
  command: string,
  timeoutMs = 300_000,
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  try {
    const result = await session.sandbox.commands.run(command, {
      timeoutMs,
    });
    return {
      stdout: result.stdout,
      stderr: result.stderr,
      exitCode: result.exitCode,
    };
  } catch (err) {
    const fromExit = commandResultFromError(err);
    if (fromExit) {
      return fromExit;
    }
    throw err;
  }
}

export function getPreviewUrl(session: SandboxSession, port: number): string {
  return session.sandbox.getHost(port);
}

export async function writeWorkspaceFiles(
  session: SandboxSession,
  files: Array<{ path: string; content: string }>,
): Promise<void> {
  for (const file of files) {
    await session.sandbox.files.write(
      `${sandboxWorkspace()}/${file.path}`,
      file.content,
    );
  }
}

export async function readWorkspaceFile(
  session: SandboxSession,
  path: string,
): Promise<string> {
  return session.sandbox.files.read(`${sandboxWorkspace()}/${path}`);
}

export async function downloadDistToHost(
  session: SandboxSession,
  hostPath: string,
): Promise<string> {
  const { execSync } = await import("node:child_process");
  const { mkdirSync, writeFileSync, rmSync } = await import("node:fs");
  const result = await runCommand(
    session,
    `cd ${sandboxWorkspace()} && tar cz dist | base64 -w0`,
    180_000,
  );
  if (result.exitCode !== 0) {
    throw new Error(`Failed to export dist: ${result.stderr}`);
  }
  rmSync(hostPath, { recursive: true, force: true });
  mkdirSync(hostPath, { recursive: true });
  writeFileSync("/tmp/flumen-dist.tgz", Buffer.from(result.stdout.trim(), "base64"));
  execSync(`tar xzf /tmp/flumen-dist.tgz -C ${hostPath} --strip-components=1`, {
    stdio: "inherit",
  });
  return hostPath;
}
