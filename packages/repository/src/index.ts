import { Buffer } from "node:buffer";
import { lstat, mkdir, rm } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { simpleGit, type SimpleGit } from "simple-git";

export interface RepositoryConfig {
  baseUrl: string;
  owner: string;
  token: string;
  username: string;
  authorName: string;
  authorEmail: string;
  readerUsername?: string;
}

export interface RepositoryIdentity {
  owner: string;
  name: string;
  defaultBranch: string;
}

export interface RepositoryTreeEntry {
  path: string;
  type: "blob" | "tree";
  size?: number;
}

export class RepositoryError extends Error {
  constructor(
    public readonly code:
      | "repository_not_ready"
      | "file_not_found"
      | "binary_file"
      | "file_too_large"
      | "forbidden_path"
      | "source_conflict",
    message: string,
  ) {
    super(message);
  }
}

export function repositoryNameForGame(gameId: string) {
  const safe = gameId.toLowerCase().replace(/[^a-z0-9._-]+/g, "-");
  return `game-${safe}`.slice(0, 100);
}

const forbiddenSegments = new Set([".git", ".opencode", ".turbo", "node_modules", "dist"]);

export function normalizeRepositoryPath(input = "") {
  const path = input.replaceAll("\\", "/").replace(/^\.\//, "");
  const segments = path.split("/").filter(Boolean);
  if (
    path.startsWith("/") ||
    /^[a-z]:\//i.test(path) ||
    /[\u0000-\u001f\u007f]/.test(path) ||
    segments.includes("..") ||
    segments.some((segment) => forbiddenSegments.has(segment)) ||
    segments.some((segment) => /^\.env(?:\.|$)/i.test(segment)) ||
    segments.some((segment) => /^(?:credentials?|secrets?)\.(?:json|ya?ml|toml)$/i.test(segment))
  ) {
    throw new RepositoryError("forbidden_path", "Repository path is not readable");
  }
  return segments.join("/");
}

export function assertPathInside(root: string, candidate: string) {
  const resolvedRoot = resolve(root);
  const resolvedCandidate = resolve(candidate);
  if (resolvedCandidate !== resolvedRoot && !resolvedCandidate.startsWith(`${resolvedRoot}${sep}`)) {
    throw new RepositoryError("forbidden_path", "Path escapes repository root");
  }
}

export function isUnsafeWorkspaceEntry(stat: {
  isSymbolicLink(): boolean;
  isDirectory(): boolean;
  isFile(): boolean;
  nlink: number;
}) {
  return stat.isSymbolicLink()
    || (!stat.isDirectory() && !stat.isFile())
    || (stat.isFile() && stat.nlink > 1);
}

export function decodeTextFile(content: string, maxBytes = 256 * 1024) {
  const bytes = Buffer.from(content, "base64");
  if (bytes.byteLength > maxBytes) {
    throw new RepositoryError("file_too_large", "File exceeds the read limit");
  }
  if (bytes.some((byte) => byte === 0 || (byte < 0x09 || (byte > 0x0d && byte < 0x20)))) {
    throw new RepositoryError("binary_file", "Binary files cannot be read");
  }
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new RepositoryError("binary_file", "File is not valid UTF-8 text");
  }
  return { text, size: bytes.byteLength };
}

export class ForgejoClient {
  private readonly apiUrl: string;

  constructor(private readonly config: RepositoryConfig) {
    this.apiUrl = `${config.baseUrl.replace(/\/$/, "")}/api/v1`;
  }

  identity(gameId: string): RepositoryIdentity {
    return { owner: this.config.owner, name: repositoryNameForGame(gameId), defaultBranch: "main" };
  }

  cloneUrl(repository: RepositoryIdentity) {
    return `${this.config.baseUrl.replace(/\/$/, "")}/${repository.owner}/${repository.name}.git`;
  }

  async ensureRepository(gameId: string) {
    const repository = this.identity(gameId);
    const existing = await this.request(`/repos/${repository.owner}/${repository.name}`, {
      allowNotFound: true,
    });
    if (!existing) {
      await this.request(`/orgs/${repository.owner}/repos`, {
        method: "POST",
        body: JSON.stringify({
          name: repository.name,
          private: true,
          default_branch: repository.defaultBranch,
          auto_init: false,
        }),
      });
    }
    if (this.config.readerUsername) {
      await this.request(
        `/repos/${repository.owner}/${repository.name}/collaborators/${encodeURIComponent(this.config.readerUsername)}`,
        { method: "PUT", body: JSON.stringify({ permission: "read" }) },
      );
    }
    return repository;
  }

  async getBranchHead(repository: RepositoryIdentity, branch = repository.defaultBranch) {
    const data = (await this.request(
      `/repos/${repository.owner}/${repository.name}/branches/${encodeURIComponent(branch)}`,
      { allowNotFound: true },
    )) as { commit?: { id?: string } } | null;
    return data?.commit?.id ?? null;
  }

  async deleteRepository(repository: RepositoryIdentity) {
    await this.request(`/repos/${repository.owner}/${repository.name}`, { method: "DELETE" });
  }

  async listFiles(repository: RepositoryIdentity, commit: string, path = "") {
    const prefix = normalizeRepositoryPath(path);
    const data = (await this.request(
      `/repos/${repository.owner}/${repository.name}/git/trees/${encodeURIComponent(commit)}?recursive=true`,
    )) as { tree?: Array<{ path?: string; type?: string; size?: number }> };
    return (data.tree ?? [])
      .filter((entry) => entry.path && (entry.type === "blob" || entry.type === "tree"))
      .filter((entry) => !prefix || entry.path === prefix || entry.path!.startsWith(`${prefix}/`))
      .filter((entry) => {
        try {
          normalizeRepositoryPath(entry.path!);
          return true;
        } catch {
          return false;
        }
      })
      .slice(0, 500)
      .map((entry) => ({
        path: entry.path!,
        type: entry.type as "blob" | "tree",
        ...(typeof entry.size === "number" ? { size: entry.size } : {}),
      }));
  }

  async readFile(repository: RepositoryIdentity, commit: string, inputPath: string) {
    const path = normalizeRepositoryPath(inputPath);
    if (!path) throw new RepositoryError("forbidden_path", "File path is required");
    const data = (await this.request(
      `/repos/${repository.owner}/${repository.name}/contents/${path.split("/").map(encodeURIComponent).join("/")}?ref=${encodeURIComponent(commit)}`,
      { allowNotFound: true },
    )) as { type?: string; content?: string; encoding?: string } | null;
    if (!data || data.type !== "file" || data.encoding !== "base64" || !data.content) {
      throw new RepositoryError("file_not_found", "File was not found at this revision");
    }
    return { path, ...decodeTextFile(data.content.replaceAll("\n", "")) };
  }

  private async request(
    path: string,
    options: RequestInit & { allowNotFound?: boolean } = {},
  ): Promise<unknown | null> {
    const response = await fetch(`${this.apiUrl}${path}`, {
      ...options,
      headers: {
        accept: "application/json",
        authorization: `token ${this.config.token}`,
        ...(options.body ? { "content-type": "application/json" } : {}),
        ...options.headers,
      },
    });
    if (options.allowNotFound && response.status === 404) return null;
    if (!response.ok) {
      throw new RepositoryError(
        "repository_not_ready",
        `Forgejo ${response.status}: ${(await response.text()).slice(0, 500)}`,
      );
    }
    return response.status === 204 ? null : response.json();
  }
}

function authenticatedGit(config: RepositoryConfig, baseDir?: string): SimpleGit {
  const authorization = Buffer.from(`${config.username}:${config.token}`).toString("base64");
  const inheritedEnvironment = Object.fromEntries(
    ["PATH", "HOME", "TMPDIR", "TEMP", "TMP", "LANG", "LC_ALL", "TZ"]
      .map((key) => [key, process.env[key]])
      .filter((entry): entry is [string, string] => typeof entry[1] === "string"),
  );
  return simpleGit({
    ...(baseDir ? { baseDir } : {}),
    // This process constructs the single http.extraHeader entry itself. simple-git
    // blocks all GIT_CONFIG_COUNT usage by default, so opt in only for this
    // narrowly-scoped client instead of weakening Git globally.
    unsafe: { allowUnsafeConfigEnvCount: true },
  }).env({
    ...inheritedEnvironment,
    GIT_TERMINAL_PROMPT: "0",
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0: "http.extraHeader",
    GIT_CONFIG_VALUE_0: `Authorization: Basic ${authorization}`,
  });
}

async function pushMain(git: SimpleGit) {
  try {
    await git.push("origin", "HEAD:main");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/non-fast-forward|fetch first|\[rejected\]/i.test(message)) {
      throw new RepositoryError("source_conflict", "Repository main changed during push");
    }
    throw error;
  }
}

async function assertIndexSafe(git: SimpleGit, root: string) {
  const records = (await git.raw(["ls-files", "--stage", "-z"])).split("\0").filter(Boolean);
  for (const record of records) {
    const match = /^(\d+) [0-9a-f]+ \d+\t([\s\S]+)$/.exec(record);
    if (!match) throw new RepositoryError("forbidden_path", "Unexpected Git index entry");
    const [, mode, path] = match;
    normalizeRepositoryPath(path!);
    if (mode !== "100644" && mode !== "100755") {
      throw new RepositoryError("forbidden_path", `Links and submodules are forbidden: ${path}`);
    }
    try {
      const stat = await lstat(join(root, path!));
      if (stat.isSymbolicLink() || (!stat.isDirectory() && stat.nlink > 1)) {
        throw new RepositoryError("forbidden_path", `Links are forbidden: ${path}`);
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
}

export class GitWorkspace {
  constructor(private readonly config: RepositoryConfig) {}

  async clone(repository: RepositoryIdentity, destination: string) {
    await rm(destination, { recursive: true, force: true });
    await mkdir(dirname(destination), { recursive: true });
    const client = new ForgejoClient(this.config);
    await authenticatedGit(this.config).clone(client.cloneUrl(repository), destination, [
      "--branch",
      repository.defaultBranch,
      "--single-branch",
    ]);
    const git = authenticatedGit(this.config, destination);
    await this.configureAuthor(git);
    await assertIndexSafe(git, destination);
    return { git, commit: (await git.revparse(["HEAD"])).trim() };
  }

  async initialize(repository: RepositoryIdentity, sourceDir: string) {
    const git = authenticatedGit(this.config, sourceDir);
    await git.init(false, { "--initial-branch": repository.defaultBranch });
    await this.configureAuthor(git);
    await git.add("-A");
    await assertIndexSafe(git, sourceDir);
    await git.commit("chore: initialize game workspace");
    const client = new ForgejoClient(this.config);
    await git.addRemote("origin", client.cloneUrl(repository));
    await git.push(["-u", "origin", repository.defaultBranch]);
    return (await git.revparse(["HEAD"])).trim();
  }

  async commitAndPush(
    checkout: string,
    input: { baseCommit: string; runId: string; message?: string },
  ) {
    const git = authenticatedGit(this.config, checkout);
    await this.configureAuthor(git);
    const remoteHead = (await git.listRemote(["--heads", "origin", "main"]))
      .trim()
      .split(/\s+/)[0];
    if (remoteHead && remoteHead !== input.baseCommit) {
      throw new RepositoryError("source_conflict", "Repository main changed during the run");
    }
    await git.add("-A");
    await assertIndexSafe(git, checkout);
    const status = await git.status();
    if (status.isClean()) return input.baseCommit;
    await git.commit([
      input.message ?? "feat(game): apply builder changes",
      `Flumen-Run-Id: ${input.runId}`,
    ]);
    await pushMain(git);
    return (await git.revparse(["HEAD"])).trim();
  }

  async restoreAndPush(
    checkout: string,
    input: { baseCommit: string; targetCommit: string; runId: string },
  ) {
    if (!/^[0-9a-f]{40,64}$/i.test(input.targetCommit)) {
      throw new RepositoryError("repository_not_ready", "Rollback target is not a commit SHA");
    }
    const git = authenticatedGit(this.config, checkout);
    await this.configureAuthor(git);
    const remoteHead = (await git.listRemote(["--heads", "origin", "main"]))
      .trim()
      .split(/\s+/)[0];
    if (remoteHead !== input.baseCommit) {
      throw new RepositoryError("source_conflict", "Repository main changed during rollback");
    }
    await git.raw(["restore", `--source=${input.targetCommit}`, "--", "."]);
    await git.raw(["clean", "-fd"]);
    await git.add("-A");
    await assertIndexSafe(git, checkout);
    await git.raw([
      "commit",
      "--allow-empty",
      "-m",
      "revert(game): restore previous release",
      "-m",
      `Flumen-Run-Id: ${input.runId}`,
    ]);
    await pushMain(git);
    return (await git.revparse(["HEAD"])).trim();
  }

  async findRunCommit(checkout: string, runId: string) {
    const git = authenticatedGit(this.config, checkout);
    await git.fetch("origin", "main");
    const result = await git.raw([
      "log",
      "origin/main",
      "--fixed-strings",
      `--grep=Flumen-Run-Id: ${runId}`,
      "--format=%H",
      "-n",
      "1",
    ]);
    return result.trim() || null;
  }

  private async configureAuthor(git: SimpleGit) {
    await git.addConfig("user.name", this.config.authorName);
    await git.addConfig("user.email", this.config.authorEmail);
  }
}
