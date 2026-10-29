// Generated from packages/shared/src/build-plan.ts.
export type BuildPlanSettings = { framework?: string; rootDirectory?: string; installCommand?: string; buildCommand?: string; outputDirectory?: string };
export type BuildPlan = { packageManager: string; packageManagerVersion: string | null; rootDirectory: string; framework: string; installCommand: string; buildCommand: string; outputDirectory: string; warnings: string[] };
const LOCKS = { pnpm: "pnpm-lock.yaml", bun: "bun.lock", yarn: "yarn.lock", npm: "package-lock.json" } as const;
const PRESETS: Record<string, { command: string; output: string }> = {
  vite: { command: "vite build", output: "dist" },
  astro: { command: "astro build", output: "dist" },
  "next-static-export": { command: "next build", output: "out" },
  nuxt: { command: "nuxt generate", output: ".output/public" },
  "sveltekit-static": { command: "vite build", output: "build" },
  gatsby: { command: "gatsby build", output: "public" },
  "create-react-app": { command: "react-scripts build", output: "build" },
  "vue-cli": { command: "vue-cli-service build", output: "dist" },
  parcel: { command: "parcel build", output: "dist" },
  webpack: { command: "webpack", output: "dist" },
};

export function detectFramework(files: string[], packageJson: unknown, explicit?: string) {
  if (explicit && explicit !== "auto") {
    explicit = ({ nextjs: "next-static-export", nuxtjs: "nuxt", sveltekit: "sveltekit-static", vue: "vue-cli" } as Record<string, string>)[explicit] ?? explicit;
    if (explicit === "other" || explicit === "custom") return "custom";
    if (!PRESETS[explicit]) throw new Error("unsupported_framework");
    return explicit;
  }
  const pkg = packageJson as { dependencies?: Record<string, unknown>; devDependencies?: Record<string, unknown>; scripts?: { build?: string } } | null;
  const deps = { ...pkg?.dependencies, ...pkg?.devDependencies };
  const script = typeof pkg?.scripts?.build === "string" ? pkg.scripts.build : "";
  const command = (name: string) => new RegExp(`(?:^|[;&|]\\s*|\\s)(?:${name})\\b`).test(script);
  const config = (name: string) => files.some(file => new RegExp(`^${name}\\.config\\.(?:[cm]?[jt]s)$`).test(file));
  // Specific frameworks win over the bundler they also depend on.
  if (deps.next || command("next") || config("next")) return "next-static-export";
  if (deps.nuxt || command("nuxt|nuxi") || config("nuxt")) return "nuxt";
  if (deps.astro || command("astro") || config("astro")) return "astro";
  if (deps["@sveltejs/kit"]) return "sveltekit-static";
  if (deps.gatsby || command("gatsby")) return "gatsby";
  if (deps["react-scripts"] || command("react-scripts")) return "create-react-app";
  if (deps["@vue/cli-service"] || command("vue-cli-service")) return "vue-cli";
  if (deps.vite || command("vite") || config("vite")) return "vite";
  if (deps.parcel || deps["parcel-bundler"] || command("parcel")) return "parcel";
  if (deps.webpack || command("webpack") || config("webpack")) return "webpack";
  return "custom";
}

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
  const framework = detectFramework(files, pkg, settings.framework);
  const preset = PRESETS[framework];
  if (!settings.buildCommand && !buildScript && !preset) throw new Error("build_script_missing");
  const vite = Boolean(buildScript && /(?:^|[;&|]\s*)(?:(?:npx|bunx|pnpm exec)\s+)?vite\s+build\b/.test(buildScript));
  const outputDirectory = settings.outputDirectory ?? preset?.output ?? "dist";
  const presetCommand = preset ? `${runner} ${manager === "npm" ? "exec --no --" : manager === "pnpm" ? "exec" : "run"} ${preset.command}` : "";
  if (framework === "next-static-export" || framework === "sveltekit-static") warnings.push("static_export_required: configure the framework's static export/adapter; server-rendered output is not a browser artifact");
  return { packageManager: manager, packageManagerVersion: version, rootDirectory: settings.rootDirectory ?? ".", framework,
    installCommand: settings.installCommand ?? install,
    buildCommand: settings.buildCommand ?? (buildScript ? `${runner} run build${vite && framework === "vite" ? manager === "npm" ? " -- --base=./" : " --base=./" : ""}` : presetCommand),
    outputDirectory, warnings };
}
