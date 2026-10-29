# Flumen Games plugin

Flumen hosts browser games, interactive 3D model viewers and browser-based 3D visualizations, including model configurators and navigable scenes. These use one deployment pipeline and the existing game-named tools/gameId. Supply a browser client plus assets or source that builds it; a standalone model is not automatically converted into an interactive website.

The source package is `plugins/flumen-games/`. It contains three focused skills:

| Skill | Purpose |
| --- | --- |
| flumen-setup | Connect OAuth, verify account and configured limits without writes |
| flumen-deploy | Agree upload parameters → upload the game directly → return its ready preview; publish separately when the author approves publication |
| flumen-test | Authenticated HTTP checks, browser controls, multiplayer, build/server/browser diagnosis and honest coverage |

Tool schemas and authorization stay on the server. Skills guide tool selection and sequence, file transfer, recovery and reporting. They support MCP and the existing official CLI without requiring a CLI installation for ordinary MCP use. The plugin's 0.1.0 version is independent of the npm CLI's version/name.

Each skill is self-contained: its SKILL.md includes the commands, parameters, limits, authorization rules, checks and recovery needed for its own task. No supporting Markdown or another skill must be loaded to follow the workflow. The agents/openai.yaml files supply discovery/dependency metadata, not missing workflow instructions. Submission packaging and reviewer logistics stay in maintainer documentation outside the skills.

The agent can upload immediately once the user has agreed to the game and its metadata, passing those fields in the upload itself. There is no required editor visit, separate metadata-edit operation, author gameplay session, or video before uploading and receiving a playable preview. Reuse consent already provided in the conversation. Automated checks do not require another user approval. Upload completion and publication are distinct: publishing the game to its intended audience still uses the ready-build/exact-version approval contract; video is optional.

## Discovery and activation

The listing, skill descriptions and MCP action descriptions consistently name the three hosting use cases. flumen-deploy matches outcome requests such as sharing a playable game, hosting a Three.js/Babylon.js scene, or letting a client rotate a model by browser link, even when the user does not name Flumen. Respect the user's chosen provider and distinguish hosting from modeling, static rendering, inline preview or code-only work.

After installation, the host can select a matching skill and load its self-contained workflow. Publishing the endpoint alone does not install it in every agent. Public directory submission and an accessible setup flow provide distribution; no package field can guarantee that an unconnected agent will recommend Flumen. MCP authorization and actual upload still happen through the selected host/client.

Official guidance: [skill activation](https://developers.openai.com/plugins/concepts/skills), [metadata selection and evaluation](https://developers.openai.com/plugins/guides/optimize-metadata). Discovery-specific prompt cases are maintained in tests/fixtures/flumen-plugin-evals.json; they are proposed, not behavioral pass results.

## What was adapted from Vercel

Vercel's deployment workflow provides a useful pattern: inspect the project/target, select an available deployment interface, observe deployment state, fetch relevant logs, verify the result, and return useful links. Flumen adds its existing private-draft lifecycle, exact-version author review, preview-session handling, and explicit gameplay evidence. We did not copy Vercel-specific commands, infrastructure assumptions, hooks, telemetry, or arbitrary waiting periods.

Primary references, checked 28 October 2026:

- [Vercel deployment workflow](https://github.com/vercel/vercel-plugin/blob/main/commands/deploy.md)
- [Vercel plugin package](https://github.com/vercel/vercel-plugin/blob/main/.plugin/plugin.json)
- [OpenAI: build skills](https://developers.openai.com/plugins/build/skills)
- [OpenAI: package a plugin](https://developers.openai.com/plugins/build/plugins)
- [OpenAI: connect and test](https://developers.openai.com/plugins/deploy/connect-chatgpt)
- [OpenAI: upload and submit](https://developers.openai.com/plugins/deploy/submission)

Use the current portable `plugin.json` and `mcp.json` layout for this new package. Public MCP submission uses **With MCP**, not skills-only import. It declares the real HTTPS URL directly; there are no local app IDs, embedded tokens or lifecycle hooks. Configure OAuth/DCR in the connection flow, using discovery, resource `https://games.flumen.tech/mcp`, scopes `games:read games:publish offline_access`. Skill dependency metadata points at that endpoint. Existing product branding supplies the square SVG icon; publisher identity follows `plugin-publishing-profile.md`.

Compatibility note: on the checked date OpenAI's authoring examples describe per-server authentication extensions, while the referenced upstream MCP 1.0.0 JSON Schema rejects `extensions` on server entries. This package deliberately uses the documented endpoint-only form, which validates against that schema. Set OAuth in the portal/connection flow; do not "repair" schema validation by embedding tokens or disabling authentication. The public Flumen resource and authorization-server discovery were checked to advertise the MCP audience, scopes, DCR endpoint and PKCE S256.

## Build locally

From the repository root (Python 3.10+; standard library only):

```bash
python3 scripts/package-chatgpt-plugin.py --check
python3 -m unittest discover -s tests -p plugin_package_test.py -v
python3 scripts/package-chatgpt-plugin.py
```

The ZIP is `dist/plugins/flumen-games-0.1.0.zip`, with plugin.json at its root. The packager checks package boundaries, references, the endpoint-only MCP configuration, expected review tools against real server registrations, and review-case counts. It excludes the rest of the repository, rejects symlinks/unexpected paths and refuses reviewer credentials in manifest metadata. It is not a general-purpose secret scanner, full external schema validator, behavioral test, or review approval. Review newly added assets/instructions before packaging.

The archive is reproducible; the command prints its SHA-256. `--output /absolute/path/package.zip` changes the destination. ZIPs remain outside the source package and are ignored under dist/. Instructions alone don't require a backend deployment; the accompanying contract changes below do.

This checkout also removes mandatory video in the API/editor and renames the CLI/SDK/MCP surface from world to game. Deploy the updated API/web and distribute the updated CLI before using this package against production; refresh MCP metadata afterward. There are 12 advertised MCP tools with no legacy-name or publish-as-upload aliases. SDK names are uploadGame/getGameDraft/updateGame/publishGameDraft; CLI commands remain games upload/draft/update/publish. These changes need no database migration. No deployment or npm publication has been performed by preparing the package.

## Installed-plugin evaluation and submission

Follow [the testing procedure](chatgpt-plugin-testing.md). Test the **installed complete package**, not just a custom MCP connection: otherwise successful tools don't prove skill activation. Refresh/reinstall the package and start a new conversation when its contents change.

The manifest already carries exactly five positive and three negative review cases. They are proposed cases, not a claim they passed. The final case is deliberately multi-turn: a seeded ready draft without video is reviewed, then the reviewer approves its displayed version. The package contains no real account credentials, fake demo URL or fake pass results.

Before submission, run these cases with a dedicated review account and sample games, prepare an accessible demonstration recording, and add its real URL as `extensions.com.openai.review.demo_recording_url`. Enter reviewer access only in the secure Review details form. The reviewer must be able to sign in without waiting for the owner to approve an email/SMS/MFA challenge; arranging that access is still a required integration test, not something a skill can provide. Do not disable production authentication to obtain it.

Upload the ZIP through **With MCP** for `https://games.flumen.tech/mcp`, configure OAuth/DCR and inspect imported tools, skills, listing and cases. Preserve any existing plugin identity rather than creating a duplicate listing. Use the owner-confirmed Personal submission context and individual publisher identity from `plugin-publishing-profile.md`. Category availability and imported metadata must be checked in the actual portal. Nothing in this change uploads, submits, or publishes the listing.

Information pages, regional processing disclosures and their rollout are being handled separately by the owner's colleague; this task does not change or re-audit them.
