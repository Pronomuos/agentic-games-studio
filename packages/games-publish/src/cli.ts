#!/usr/bin/env node
import { CLI_USER_AGENT } from "./constants.js";
import { gameLogs } from "./client.js";
import { inspectProject } from "./inspect.js";
import open from "open";
import { createInterface } from "node:readline/promises";
import { listGames, deleteGame, uploadGame, updateGame, getGameDraft, publishGameDraft, publishStatus, checkGamePreview } from "./index.js";
import { loginWithDeviceGrant, logout } from "./login.js";
import { whoami } from "./whoami.js";
import { parseCliArgv } from "./cli-args.js";
import { setSessionTokenOverride } from "./session.js";

const CLI = "flumen-publish";

const GENERAL_HELP = `Flumen Publish — host browser games, interactive web experiences and 3D visualizations
Package @flumen-publish/games; command flumen-publish

Commands:
  ${CLI} login                         Sign in through the browser
  ${CLI} whoami                        Show the current account
  ${CLI} games inspect [folder]        Show detected project and build plan
  ${CLI} games check <game-id>         Check a private preview and its resources over HTTP
  ${CLI} games list                    List your games
  ${CLI} games upload [options]        Upload a private draft and open the playable preview
  ${CLI} games draft <id>              Read a draft and its current version
  ${CLI} games update <id> [options]   Update draft text or upload --video <path>
  ${CLI} games publish <id> --version <n>  Publish an approved draft revision
  ${CLI} games logs <id> [--type build|runtime]  Read your game logs
  ${CLI} games status <game-id>        Show the latest publish status
  ${CLI} games delete <game-id> [--yes]  Permanently delete an owned game and its draft
  ${CLI} logout                        Remove the saved login

Run \`${CLI} games upload --help\` for upload options.`;

const PUBLISH_HELP = `Upload a browser game or interactive web experience as a private draft

Three.js, React Three Fiber, Babylon.js, Phaser, PixiJS, PlayCanvas, Unity WebGL,
Godot Web, WebGL applications, interactive 3D models and visualizations.

Provide a browser client with index.html and its models, textures and other assets.
A raw GLB/GLTF or native 3D file needs a browser viewer; this command does not convert it.
The games commands and game ID also represent 3D projects.

Automatic project detection:
  ${CLI} games upload [folder] --title "My game"

Static game (index.html is already present):
  ${CLI} games upload --dir <folder> --title "My game"

Source project (Flumen installs dependencies and runs the build):
  ${CLI} games upload --source <folder> --title "My game"

Options:
  --game <id>           Update an existing game; omit to create or reuse by title
  --archive <zip>       Upload an existing ZIP instead of a directory
  --kind <value>        static or source; overrides ZIP/folder detection
  --title <text>        Required title, 1–100 characters; confirm it with the author
  --description <text>  Optional description, up to 5,000 characters
  --category <text>     Game category
  --tags <list>         Comma-separated tags
  --engine <name>       html5, threejs, unity_web, or godot_web
  --thumbnail <path>    PNG, JPEG, or WebP cover for the draft
  --visibility <value>  unlisted (new games) or public after manual publishing

  --no-open             Print URLs without opening the browser
  --open-editor         Open the editor instead of the playable preview

Pass title, description and other metadata directly with upload.
Omit --visibility on updates to preserve the current audience.
The game stays a draft until you publish in the editor or run games publish <id> --version <n> after the author approves.
For a multiplayer game, include flumen.json with client and server settings.
Servers run on Node.js 24 and start when players arrive.
Upload limits: ZIP up to 1 GiB, 15,000 files, 2 GiB unpacked.

Generated folders such as node_modules, .git, .github, and .turbo are ignored. Safe project config files and empty placeholders are accepted. Credentials and secret files are rejected.`;

function option(args: string[], flag: string) {
  const index = args.indexOf(flag);
  return index < 0 ? undefined : args[index + 1];
}

async function main() {
  const { token, json, command, args } = parseCliArgv(process.argv.slice(2));
  if (command === "--version" || command === "-v") { console.log(CLI_USER_AGENT.split("/").at(-1)); return; }
  setSessionTokenOverride(token);

  if (command === "login") {
    const result = await loginWithDeviceGrant({
      onStatus: json ? undefined : (message) => console.log(message),
    });
    if (json) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      const label = result.handle ? `@${result.handle}` : "your account";
      console.log(`Logged in as ${label}`);
    }
  } else if (command === "logout") {
    const result = await logout();
    console.log(json ? JSON.stringify(result, null, 2) : "Logged out");
  } else if (command === "whoami") {
    try {
      const account = await whoami();
      if (json) console.log(JSON.stringify(account, null, 2));
      else console.log(`${account.displayName} (@${account.handle}) <${account.email}>`);
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    }
  } else if (command === "games") {
    const [subcommand = "list", ...gameArgs] = args;
    if (subcommand === "--help" || subcommand === "-h") {
      console.log(GENERAL_HELP);
      return;
    }
    if (subcommand === "logs") {
      if (gameArgs.includes("--help") || gameArgs.includes("-h")) { console.log("flumen-publish games logs <id> [--type build|runtime] [--lines 200]"); return; }
      if (!gameArgs[0] || gameArgs[0].startsWith("--")) throw new Error("Usage: flumen-publish games logs <id> [--type build|runtime] [--lines 200]");
      const logs = await gameLogs(gameArgs[0], (option(gameArgs, "--type") ?? "build") as "build" | "runtime", Number(option(gameArgs, "--lines") ?? 200));
      console.log(json ? JSON.stringify(logs, null, 2) : logs.text);
    } else if (subcommand === "inspect") {
      if (gameArgs.includes("--help") || gameArgs.includes("-h")) { console.log("flumen-publish games inspect [folder] — detect the project and show its build plan without uploading"); return; }
      console.log(JSON.stringify(await inspectProject(gameArgs[0] ?? "."), null, 2));
    } else if (subcommand === "list") {
      console.log(JSON.stringify(await listGames(option(gameArgs, "--query")), null, 2));
    } else if (subcommand === "delete") {
      if (gameArgs.includes("--help") || gameArgs.includes("-h")) {
        console.log(`${CLI} games delete <game-id> [--yes]\n\nPermanently deletes the entire game, published version, draft, comments and files; its server will be stopped. This cannot be undone. Without --yes an interactive terminal asks for the exact game ID. In scripts, pass --yes only after explicit approval of that target. Storage cleanup runs in the background.`);
        return;
      }
      const gameId = gameArgs[0];
      if (!gameId || !/^[a-zA-Z0-9_-]{1,128}$/.test(gameId) || gameArgs.slice(1).some(arg => arg !== "--yes")) throw new Error(`Usage: ${CLI} games delete <game-id> [--yes]. Provide one exact ID from games list.`);
      if (!gameArgs.includes("--yes")) {
        if (json || !process.stdin.isTTY || !process.stderr.isTTY) throw new Error("Permanent deletion needs confirmation. Pass --yes only after the user explicitly approves this exact game.");
        const rl = createInterface({ input: process.stdin, output: process.stderr });
        try {
          const answer = await rl.question(`Delete ${gameId} forever, including its published version, draft, comments and files? Type the exact game ID to confirm: `);
          if (answer.trim() !== gameId) { console.error("Deletion cancelled."); return; }
        } finally { rl.close(); }
      }
      const result = await deleteGame(gameId, { confirm: true });
      console.log(json ? JSON.stringify(result, null, 2) : `Deleted ${result.gameId}. Server shutdown and file cleanup continue in the background.`);
    } else if (subcommand === "publish") {
      if (gameArgs.includes("--help") || gameArgs.includes("-h")) {
        console.log(`Publish a reviewed draft after the author explicitly approves.\n\n${CLI} games publish <game-id> --version <reviewed-version>\n\nRead it first with games draft <game-id>. A changed revision must be reviewed again. Use games upload to upload files.`);
        return;
      }
      if (!gameArgs[0] || gameArgs[0].startsWith("--")) throw new Error(`Usage: ${CLI} games publish <game-id> --version <reviewed-version>. Use games upload to upload files.`);
      const version = Number(option(gameArgs, "--version"));
      console.log(JSON.stringify(await publishGameDraft(gameArgs[0], version), null, 2));
    } else if (subcommand === "upload") {
      if (gameArgs.includes("--help") || gameArgs.includes("-h")) {
        console.log(PUBLISH_HELP);
        return;
      }
      const buildDir = option(gameArgs, "--dir");
      const sourceDir = option(gameArgs, "--source");
      const archivePath = option(gameArgs, "--archive");
      const kind = option(gameArgs, "--kind");
      if (kind !== undefined && kind !== "static" && kind !== "source") throw new Error("Kind must be static or source.");
      if (kind && !archivePath) throw new Error("Use --kind with --archive. Use --dir for a static directory or --source for a source directory.");
      const title = option(gameArgs, "--title");
      const visibility = option(gameArgs, "--visibility");
      if (visibility !== undefined && visibility !== "public" && visibility !== "unlisted") throw new Error("Visibility must be public or unlisted.");
      const projectDir = !buildDir && !sourceDir && !archivePath ? (gameArgs[0] && !gameArgs[0].startsWith("--") ? gameArgs[0] : ".") : undefined;
      if (!title?.trim() || title.trim().length > 100) throw new Error("Provide --title with 1–100 characters. Ask the author to confirm the title before uploading.");
      let lastPhase = "";
      const result = await uploadGame({
        projectDir,
        onProgress: json ? undefined : status => {
          const phase = status.progress?.phase ?? status.status;
          if (phase !== lastPhase) { console.error(`Flumen: ${phase}`); lastPhase = phase; }
        },
        gameId: option(gameArgs, "--game"),
        buildDir,
        sourceDir,
        archivePath,
        kind: sourceDir ? "source" : kind as "source" | "static" | undefined,
        title,
        description: option(gameArgs, "--description"),
        category: option(gameArgs, "--category"),
        tags: option(gameArgs, "--tags")?.split(",").map(tag => tag.trim()).filter(Boolean),
        thumbnailPath: option(gameArgs, "--thumbnail"),
        visibility,
        engine: option(gameArgs, "--engine"),
      });
      console.log(JSON.stringify(result, null, 2));
      if (!json && !gameArgs.includes("--no-open")) await open(gameArgs.includes("--open-editor") ? result.editorUrl : result.previewUrl ?? result.editorUrl).catch(() => console.error(`Open your draft: ${result.editorUrl}`));
    } else if (subcommand === "draft" || subcommand === "update") {
      if (gameArgs.includes("--help") || gameArgs.includes("-h")) {
        console.log(subcommand === "draft"
          ? `${CLI} games draft <game-id>\n\nRead the draft, playable preview and current version.`
          : `${CLI} games update <game-id> --version <n> [--title <text>] [--description <text>] [--visibility public|unlisted] [--video <path>] [--thumbnail <path>]\n\nUpdate a draft using its current version. Upload and editing never publish it.`);
        return;
      }
      if (!gameArgs[0]) throw new Error(`Usage: ${CLI} games ${subcommand} <game-id>`);
      const result = subcommand === "draft" ? await getGameDraft(gameArgs[0]) : await updateGame(gameArgs[0], {
        title: option(gameArgs, "--title"), description: option(gameArgs, "--description"),
        version: option(gameArgs, "--version") ? Number(option(gameArgs, "--version")) : undefined,
        visibility: option(gameArgs, "--visibility") as "public" | "unlisted" | undefined,
        videoPath: option(gameArgs, "--video"), thumbnailPath: option(gameArgs, "--thumbnail"),
      });
      console.log(JSON.stringify(result, null, 2));
    } else if (subcommand === "check") {
      if (gameArgs.includes("--help") || gameArgs.includes("-h")) { console.log(`${CLI} games check <game-id> [--path /assets/main.js] [--path /style.css]\n\nChecks HTML and resources using fresh preview authorization. No browser/gameplay check.`); return; }
      if (!gameArgs[0] || gameArgs[0].startsWith("--")) throw new Error(`Usage: ${CLI} games check <game-id>`);
      const paths = gameArgs.flatMap((arg, i) => arg === "--path" ? [gameArgs[i + 1] ?? ""] : []);
      if (paths.some(path => !path.startsWith("/") || path.startsWith("//")) || paths.length > 12) throw new Error("Provide up to 12 paths beginning with /.");
      const result = await checkGamePreview(gameArgs[0], paths.length ? paths : undefined);
      console.log(JSON.stringify(result, null, 2));
      if (!result.passed) process.exitCode = 1;
    } else if (subcommand === "status") {
      if (!gameArgs[0]) throw new Error(`Usage: ${CLI} games status <game-id>`);
      console.log(JSON.stringify(await publishStatus(gameArgs[0]), null, 2));
    } else {
      throw new Error(`Unknown games command: ${subcommand}. Try: list, upload, draft, update, publish, status, check, logs, delete`);
    }
  } else {
    console.log(GENERAL_HELP);
  }
}

main().catch((error) => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
