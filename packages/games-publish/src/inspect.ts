import { existsSync } from "node:fs";
import { readFile, readdir, stat } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { createBuildPlan, type BuildPlanSettings } from "./build-plan.js";

export async function inspectProject(directory: string, explicitKind?: "static" | "source") {
  const root = resolve(directory);
  if (!(await stat(root)).isDirectory()) throw new Error("Project path must be a directory.");
  const files = await readdir(root);
  const manifest = files.includes("flumen.json") ? JSON.parse(await readFile(join(root, "flumen.json"), "utf8")) as { client?: BuildPlanSettings } : null;
  const pkg = files.includes("package.json") ? JSON.parse(await readFile(join(root, "package.json"), "utf8")) as { scripts?: { build?: string } } : null;
  const kind = explicitKind ?? (manifest || pkg?.scripts?.build ? "source" : files.includes("index.html") ? "static" : pkg ? "source" : null);
  if (kind === "static") return { kind, directory: root, buildPlan: null };
  if (kind === "source") {
    const settings = manifest?.client ?? {};
    const subpath = settings.rootDirectory ?? ".";
    if (isAbsolute(subpath) || subpath.split(/[\\/]/).includes("..")) throw new Error("Client rootDirectory must stay inside the project.");
    const client = join(root, subpath);
    if (!existsSync(join(client, "package.json"))) throw new Error("No package.json in client root; use --dir for a static export.");
    return { kind, directory: root, buildPlan: createBuildPlan(await readdir(client), JSON.parse(await readFile(join(client, "package.json"), "utf8")), settings) };
  }
  const outputs = ["dist", "build", "out"].filter(name => existsSync(join(root, name, "index.html")));
  if (outputs.length === 1) return { kind: "static" as const, directory: join(root, outputs[0]!), buildPlan: null };
  throw new Error(outputs.length > 1 ? "Multiple built exports found. Select one with --dir." : "No browser export or source project found. Provide --dir, --source or flumen.json.");
}
