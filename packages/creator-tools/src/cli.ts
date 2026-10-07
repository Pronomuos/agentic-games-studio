#!/usr/bin/env node
import { beginConnection, defaultDeviceName, deploymentStatus, disconnect, listGames, publishGame, waitForConnection } from "./index.js";
import { startMcpServer } from "./mcp.js";

function option(args: string[], flag: string) { const index = args.indexOf(flag); return index < 0 ? undefined : args[index + 1]; }

async function main() {
  const [command, ...args] = process.argv.slice(2);
  if (command === "login") {
    const started = await beginConnection(defaultDeviceName());
    console.log(`Open this URL to approve Flumen:\n${started.verificationUrl}`);
    console.log(JSON.stringify(await waitForConnection(), null, 2));
  } else if (command === "logout") console.log(JSON.stringify(await disconnect(), null, 2));
  else if (command === "games") console.log(JSON.stringify(await listGames(option(args, "--query")), null, 2));
  else if (command === "publish") {
    const buildDir = option(args, "--dir"); const title = option(args, "--title");
    if (!buildDir) throw new Error("Usage: flumen publish --dir <build-dir> [--game <id>] [--title <title>] [--visibility public|unlisted]");
    console.log(JSON.stringify(await publishGame({ gameId: option(args, "--game"), buildDir, title, description: option(args, "--description"), category: option(args, "--category"), thumbnailPath: option(args, "--thumbnail"), visibility: option(args, "--visibility") === "unlisted" ? "unlisted" : "public", engine: option(args, "--engine") }), null, 2));
  } else if (command === "status") {
    if (!args[0]) throw new Error("Usage: flumen status <deployment-id>"); console.log(JSON.stringify(await deploymentStatus(args[0]), null, 2));
  } else if (command === "mcp") await startMcpServer();
  else console.log("Flumen Creator Tools\n  flumen login\n  flumen games\n  flumen publish --dir <build-dir> [--game <id>] [--title <title>]\n  flumen status <deployment-id>\n  flumen logout\n  flumen mcp");
}

main().catch((error) => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
