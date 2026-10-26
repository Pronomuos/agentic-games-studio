// Generated from packages/shared/src/build-plan.ts.
export type BuildPlanSettings = { rootDirectory?: string; installCommand?: string; buildCommand?: string; outputDirectory?: string };
export type BuildPlan = { packageManager: string; packageManagerVersion: string | null; rootDirectory: string; framework: string; installCommand: string; buildCommand: string; outputDirectory: string; warnings: string[] };
const LOCKS = { pnpm: "pnpm-lock.yaml", bun: "bun.lock", yarn: "yarn.lock", npm: "package-lock.json" } as const;

/** Pure, shared inference. Explicit settings win; never try a sequence of builders. */
export function createBuildPlan(files: string[], packageJson: unknown, settings: BuildPlanSettings = {}): BuildPlan {
  if (!packageJson || typeof packageJson !== "object" || Array.isArray(packageJson)) throw new Error("invalid_package_json");
  for (const path of [settings.rootDirectory, settings.outputDirectory]) if (path && (/^[\\/]/.test(path) || /^[a-z]:/i.test(path) || path.split(/[\\/]/).includes(".."))) throw new Error("invalid_project_path");
  const pkg = packageJson as { packageManager?: string; scripts?: { build?: string }; dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
  const declared = typeof pkg.packageManager === "string" ? /^(npm|pnpm|yarn|bun)(?:@([0-9]+\.[0-9]+\.[0-9]+(?:-[a-zA-Z0-9.-]+)?))(?:\+sha[^ ]+)?$/.exec(pkg.packageManager) : null;
  if (pkg.packageManager && !declared) throw new Error("unsupported_package_manager");
  const detected = (Object.keys(LOCKS) as (keyof typeof LOCKS)[]).filter(name => files.includes(LOCKS[name]) || name === "bun" && files.includes("bun.lockb"));
  const manager = (declared?.[1] ?? detected[0] ?? "npm") as keyof typeof LOCKS;
  const version = declared?.[2] ?? (manager === "bun" ? "1.4.4" : manager === "yarn" ? "1.22.22" : null);
  const warnings = detected.length > 1 ? ["multiple_lockfiles: selected packageManager or deterministic lockfile precedence"] : [];
  let runner = manager as string;
  if (version && !(manager === "pnpm" && version === "9.15.0")) {
    const dependency = manager === "yarn" && Number(version.split(".")[0]) >= 2 ? `@yarnpkg/cli-dist@${version}` : `${manager}@${version}`;
    runner = `npx --yes --package=${dependency} -- ${manager}`;
  }
  const hasLock = detected.includes(manager);
  const install = manager === "npm" ? `${runner} ${hasLock ? "ci" : "install"}`
    : manager === "yarn" ? `${runner} install${hasLock ? Number(version?.split(".")[0] ?? 1) >= 2 ? " --immutable" : " --frozen-lockfile" : ""}`
    : `${runner} install${hasLock ? " --frozen-lockfile" : ""}`;
  const buildScript = typeof pkg.scripts?.build === "string" && pkg.scripts.build.trim() ? pkg.scripts.build : null;
  if (!settings.buildCommand && !buildScript) throw new Error("build_script_missing");
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  const vite = Boolean(buildScript && /(?:^|[;&|]\s*)(?:(?:npx|bunx|pnpm exec)\s+)?vite\s+build\b/.test(buildScript));
  const framework = vite || deps.vite ? "vite" : deps["react-scripts"] ? "create-react-app" : deps.next ? "next-static-export" : deps.astro ? "astro" : "custom";
  const outputDirectory = settings.outputDirectory ?? (framework === "create-react-app" ? "build" : framework === "next-static-export" ? "out" : "dist");
  return { packageManager: manager, packageManagerVersion: version, rootDirectory: settings.rootDirectory ?? ".", framework,
    installCommand: settings.installCommand ?? install,
    buildCommand: settings.buildCommand ?? `${runner} run build${vite ? manager === "npm" ? " -- --base=./" : " --base=./" : ""}`,
    outputDirectory, warnings };
}
