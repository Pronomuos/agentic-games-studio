import { Template, defaultBuildLogger } from "e2b";
import { template } from "./template.js";

async function main() {
  const name = process.env.E2B_TEMPLATE_NAME ?? "flumen-game-sandbox";

  await Template.build(template, name, {
    cpuCount: 2,
    memoryMB: 2048,
    onBuildLogs: defaultBuildLogger(),
  });

  console.log(`Template "${name}" build finished.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
