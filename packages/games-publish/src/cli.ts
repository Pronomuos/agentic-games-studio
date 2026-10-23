#!/usr/bin/env node
import { listGames, publishGame, publishStatus } from "./index.js";
import { loginWithDeviceGrant, logout } from "./login.js";
import { whoami } from "./whoami.js";
import { parseCliArgv } from "./cli-args.js";
import { setSessionTokenOverride } from "./session.js";

const CLI = "flumen-publish";

const GENERAL_HELP = `Flumen Publish

Commands:
  ${CLI} login                         Sign in through the browser
  ${CLI} whoami                        Show the current account
  ${CLI} games list                    List your games
  ${CLI} games publish [options]       Build/upload and publish in one command
  ${CLI} games status <game-id>        Show the latest publish status
  ${CLI} logout                        Remove the saved login

Run \`${CLI} games publish --help\` for publish options.`;

const PUBLISH_HELP = `Publish a game in one command

Static game (index.html is already present):
  ${CLI} games publish --dir <folder> --title "My Game"

Source project (Flumen installs dependencies and runs the build):
  ${CLI} games publish --source <folder> --title "My Game"

Options:
  --game <id>           Update an existing game; omit to create or reuse by title
  --archive <zip>       Upload an existing ZIP instead of a directory
  --title <text>        Required when creating a new game
  --description <text>  Game description
  --category <text>     Game category
  --engine <name>       html5, threejs, unity_web, or godot_web
  --thumbnail <path>    PNG, JPEG, or WebP cover (sent with publish)
  --visibility <value>  public (default) or unlisted

For a multiplayer game, include flumen.json with client and server settings.
Servers run on Node.js 24 and start when players arrive.

Generated folders such as node_modules, .git, and .turbo are ignored.`;

function option(args: string[], flag: string) {
  const index = args.indexOf(flag);
  return index < 0 ? undefined : args[index + 1];
}

async function main() {
  const { token, json, command, args } = parseCliArgv(process.argv.slice(2));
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
    } catch {
      console.error(`Not logged in. Run ${CLI} login.`);
      process.exitCode = 1;
    }
  } else if (command === "games") {
    const [subcommand = "list", ...gameArgs] = args;
    if (subcommand === "--help" || subcommand === "-h") {
      console.log(GENERAL_HELP);
      return;
    }
    if (subcommand === "list") {
      console.log(JSON.stringify(await listGames(option(gameArgs, "--query")), null, 2));
    } else if (subcommand === "publish") {
      if (gameArgs.includes("--help") || gameArgs.includes("-h")) {
        console.log(PUBLISH_HELP);
        return;
      }
      const buildDir = option(gameArgs, "--dir");
      const sourceDir = option(gameArgs, "--source");
      const archivePath = option(gameArgs, "--archive");
      const title = option(gameArgs, "--title");
      if (!buildDir && !sourceDir && !archivePath) {
        throw new Error(
          `Usage: ${CLI} games publish (--dir <build-dir> | --source <dir> | --archive <zip>) [--game <id>] [--title <title>]`,
        );
      }
      console.log(JSON.stringify(await publishGame({
        gameId: option(gameArgs, "--game"),
        buildDir,
        sourceDir,
        archivePath,
        kind: sourceDir ? "source" : undefined,
        title,
        description: option(gameArgs, "--description"),
        category: option(gameArgs, "--category"),
        thumbnailPath: option(gameArgs, "--thumbnail"),
        visibility: option(gameArgs, "--visibility") === "unlisted" ? "unlisted" : "public",
        engine: option(gameArgs, "--engine"),
      }), null, 2));
    } else if (subcommand === "status") {
      if (!gameArgs[0]) throw new Error(`Usage: ${CLI} games status <game-id>`);
      console.log(JSON.stringify(await publishStatus(gameArgs[0]), null, 2));
    } else {
      throw new Error(`Unknown games command: ${subcommand}. Try: list, publish, status`);
    }
  } else {
    console.log(GENERAL_HELP);
  }
}

main().catch((error) => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
