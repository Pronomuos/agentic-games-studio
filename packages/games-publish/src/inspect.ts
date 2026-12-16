import { existsSync } from "node:fs";
import { readFile, readdir, stat } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { createBuildPlan, type BuildPlanSettings } from "./build-plan.js";
import { detectDeployKind, findProjectManifest, staticOutputDirectory } from "./deploy-kind.js";

export async function inspectProject(directory: string, explicitKind?: "static" | "source") {
  const root = resolve(directory);
  if (!(await stat(root)).isDirectory()) throw new Error("Project path must be a directory.");
  const files = await readdir(root);
  if (explicitKind === "static") return { kind: explicitKind, directory: root, framework: "static-html", buildPlan: null };
  const manifestName = findProjectManifest(files);
  const manifest = manifestName ? JSON.parse(await readFile(join(root, manifestName), "utf8")) as { client?: BuildPlanSettings; server?: unknown } : null;
  const pkg = files.includes("package.json") ? JSON.parse(await readFile(join(root, "package.json"), "utf8")) : undefined;
  const markers = [...files, ...["dist", "build", "out", "public"].filter(name => existsSync(join(root, name, "index.html"))).map(name => `${name}/index.html`)];
  const kind = detectDeployKind(markers, explicitKind, pkg);
  if (kind === "static") return { kind, directory: join(root, staticOutputDirectory(markers) ?? "."), framework: "static-html", buildPlan: null };
  if (kind === "source") {
    const settings = { ...manifest?.client, rootDirectory: manifest?.client?.rootDirectory ?? (manifest?.server ? "client" : ".") };
    const subpath = settings.rootDirectory ?? ".";
    if (isAbsolute(subpath) || subpath.split(/[\\/]/).includes("..")) throw new Error("Client rootDirectory must stay inside the project.");
    const client = join(root, subpath);
    if (!existsSync(join(client, "package.json"))) throw new Error("No package.json in client root; use --dir for a static export.");
    const buildPlan = createBuildPlan(await readdir(client), JSON.parse(await readFile(join(client, "package.json"), "utf8")), settings);
    return { kind, directory: root, framework: buildPlan.framework, buildPlan };
  }
  throw new Error("No browser export or source project found. Provide --dir, --source or studio.json.");
}
