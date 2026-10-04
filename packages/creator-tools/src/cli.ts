#!/usr/bin/env node
import {
  connectAndWait,
  defaultDeviceName,
  deploymentStatus,
  deployPreview,
  listGames,
  waitForDeployment,
} from "./index.js";
import { startMcpServer } from "./mcp.js";

function option(args: string[], flag: string) {
  const index = args.indexOf(flag);
  return index < 0 ? undefined : args[index + 1];
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  switch (command) {
    case "connect": {
      if (!args[0]) throw new Error("Usage: romax connect <code>");
      console.log("Approve this device in the Romax Telegram Mini App…");
      console.log(JSON.stringify(await connectAndWait(args[0], defaultDeviceName()), null, 2));
      break;
    }
    case "games": {
      console.log(JSON.stringify(await listGames(), null, 2));
      break;
    }
    case "deploy": {
      const gameId = option(args, "--game");
      const buildDir = option(args, "--dir");
      if (!gameId || !buildDir) throw new Error("Usage: romax deploy --game <game_id> --dir <web-build-dir> [--engine html5|threejs|unity_web|godot_web]");
      const uploaded = await deployPreview({ gameId, buildDir, engine: option(args, "--engine") });
      console.log(JSON.stringify(uploaded, null, 2));
      if ("deploymentId" in uploaded && uploaded.status === "uploaded") {
        console.log(JSON.stringify(await waitForDeployment(uploaded.deploymentId), null, 2));
      }
      break;
    }
    case "status": {
      if (!args[0]) throw new Error("Usage: romax status <deployment_id>");
      console.log(JSON.stringify(await deploymentStatus(args[0]), null, 2));
      break;
    }
    case "mcp": {
      await startMcpServer();
      break;
    }
    default:
      console.log("Romax Creator Tools\n  romax connect <code>\n  romax games\n  romax deploy --game <id> --dir <web-build-dir>\n  romax status <deployment-id>\n  romax mcp");
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
