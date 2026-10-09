import { Template, defaultBuildLogger } from "e2b";
import { creatorBuildTemplate } from "./creator-template.js";

async function main() {
  const name = process.env.E2B_CREATOR_TEMPLATE_NAME ?? "flumen-creator-build";

  await Template.build(creatorBuildTemplate, name, {
    cpuCount: 2,
    memoryMB: 4096,
    onBuildLogs: defaultBuildLogger(),
  });

  console.log(`Creator build template "${name}" build finished.`);
  console.log(`Set E2B_CREATOR_BUILD_TEMPLATE_ID=${name} for platform-worker.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
