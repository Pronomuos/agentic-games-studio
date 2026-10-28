import {readFile,writeFile} from 'node:fs/promises';
// Ship the exact server policy inside the standalone npm CLI, without a private workspace dependency.
const canonical = await readFile(new URL('../../shared/src/creator-artifact-path.ts',import.meta.url),'utf8');
await writeFile(new URL('../src/artifact-policy.ts',import.meta.url),'// Generated from packages/shared/src/creator-artifact-path.ts; edit the canonical policy.\n'+canonical);

const plan = await readFile(new URL('../../shared/src/build-plan.ts',import.meta.url),'utf8');
await writeFile(new URL('../src/build-plan.ts',import.meta.url),'// Generated from packages/shared/src/build-plan.ts.\n'+plan);
const kind = await readFile(new URL('../../shared/src/deploy-kind.ts',import.meta.url),'utf8');
await writeFile(new URL('../src/deploy-kind.ts',import.meta.url),'// Generated from packages/shared/src/deploy-kind.ts.\n'+kind);
const metadata = await readFile(new URL('../../platform-publish/src/zip-project.ts',import.meta.url),'utf8');
await writeFile(new URL('../src/zip-project.ts',import.meta.url),'// Generated from packages/platform-publish/src/zip-project.ts.\n'+metadata);
