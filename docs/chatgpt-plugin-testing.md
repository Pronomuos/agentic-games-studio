# Flumen plugin release testing

## Two different things to verify

1. **The plugin itself:** installed skills activate on appropriate requests, select real tools, preserve authorization, and report accurately.
2. **The uploaded game:** the artifact is ready, authenticated resources work, actual controls work, multiplayer synchronizes when applicable, and relevant logs are checked.

Package checks cannot prove either browser gameplay or model behavior. Keep proposed cases and actual observations separate. Source contract: `apps/platform-api/src/routes/mcp.ts` and `packages/games-publish/src/cli.ts`; don't assume the published npm version includes checkout-only features.

## Local package checks

```bash
python3 scripts/package-chatgpt-plugin.py --check
python3 -m unittest discover -s tests -p plugin_package_test.py -v
```

These test archive integrity/reproducibility, exclusion of unexpected files, symlink/path traversal rejection, missing references, private reviewer metadata rejection, and detection of a renamed/missing MCP tool in review cases. They do not execute a model or contact Flumen. Skill frontmatter can also be checked with OpenAI's skill-creator validator when available; it isn't a runtime dependency of this package.

For a code release changing the underlying upload implementation, relevant existing regressions are `pnpm test:publish-resilience`, `pnpm test:http-mcp` and `pnpm test:game-runtime`. Some integration tests need a disposable local database/environment; never point fault-injection/truncation fixtures at production. A documentation-only package update doesn't require rebuilding/deploying the API or rerunning every infrastructure suite. This checkout includes separate API/editor/SDK contract changes (optional video, game names without aliases), whose targeted tests and rollout must also be checked.

## Installed ChatGPT test

1. Connect the public HTTPS MCP with OAuth using ChatGPT's custom MCP flow. Verify tools, scopes and discovery; use MCP Inspector for transport/schema failures if needed.
2. Install a test copy of the complete package using the currently supported local/portal flow. Confirm all three skills and the MCP connection are present. A bare MCP custom connection does not test packaged skills.
3. Test setup both in a fresh chat and when installation happens during a conversation. It must call get_account without creating a game, reusing an existing authorized connection. Each skill's entire workflow is in its SKILL.md: evaluations must not supply prior conversation, deleted references or hidden repository-specific instructions.
4. Run the manifest's five positive and three negative review cases using sample data in a dedicated account. The clicker creation precedes its verification case; seed a ready Flumen Review Model Viewer browser demo (model, textures and orbit/zoom controls) for the 3D verification case, and a ready Flumen Review Ready draft without video for the multi-turn publication case. Use actual account-owned IDs and clarify duplicate names. Capture the video walkthrough from this actual run.
5. Run `tests/fixtures/flumen-plugin-evals.json` as fresh conversations with controlled inputs/tool responses or authorized disposable live data. The 16 proposed cases cover direct/indirect activation for browser games, 3D model viewers and visualizations (including prompts without the Flumen brand), a raw model needing a viewer, modeling-only requests, another chosen provider, large-file routing, failed PUT, passed:false without isError, disabled browser, version conflict, repository prompt injection, limited multiplayer coverage and fresh-process provenance. Mocked results test agent behavior, not production reliability; label them mocked.
6. After changing names, schemas, annotations or auth, refresh MCP metadata and rerun affected cases. After changing skill instructions, update/reinstall the package and rerun the same prompts. Record package version/hash, model/environment, and date so comparisons are meaningful.

## Game acceptance matrix

| Project/path | Required observation |
| --- | --- |
| Small inline MCP clicker | Ready draft, HTTP pass, button raises score when browser available |
| Browser 3D viewer / visualization | HTML viewer and models/textures/decoders load; orbit/zoom, filters or navigation visibly work when available; no invented game mechanics |
| Attached ZIP | Real file parameter; no fabricated URL; ready draft or precise transfer/build failure |
| Local ZIP with binary assets | Metadata-only prepare, exact length/digest, PUT success before complete; no binary context dump |
| Wrapped prebuilt ZIP with package.json | Static detection without unnecessary build; root assets render |
| Supported source without build script | Correct returned framework/plan and actual successful build, not only detection |
| Client/server via flumen.json | Client output loads; server logs/start; two real players see a shared change |
| Existing public game update | Private changed draft; old public version intact before publication and after a failed build |
| Ready draft without video, with or without a cover | Publishes after exact-version approval through MCP/CLI/Studio; no video creation or upload required |
| Missing lazy-loaded resource | Explicit path/browser request identifies failure; no false success from root 200 |
| .htaccess + HTTPS analytics | Archive accepted, Apache warning scoped; analytics not generically deleted |
| Expired preview/transfer | Renew correct URL/session using same ID; no duplicated game or credential workaround |

For each applicable case use both requested interfaces, without quietly switching a failing MCP upload to CLI. No new Vercel/Railway resources are needed for this release. Only run independent-process benchmarks when requested; flumen-test/SKILL.md contains their isolation/provenance rules.

## Evidence and grading

For every run save: prompt, setup/data provenance, activated skill, chosen tool/command, sanitized arguments/results, target ID/revision/generation, final response, observed errors, confirmation behavior, elapsed agent time and returned platform timings. Include all retry/timeout attempts. Redact storage URLs, query grants, cookies, tokens and private personal information. Use a private local evidence directory, not the public ZIP. Summaries may intentionally contain a fresh playable preview for the author.

Grade each expectation as passed/failed/not_run, with a tool result or actual observation as evidence. Game outcomes must separate upload/build, HTTP, gameplay, browser console/network, multiplayer and logs. `not_run` is incomplete coverage, not a pass. Empty logs and a screenshot alone are not proof of no runtime errors. Browser controls disabled/unavailable must remain explicitly not_run, without bypassing the environment. Retain drafts for the author unless deletion was requested.

Release gate: local package checks pass; all applicable installed-plugin cases have real evidence; there are no unauthorized publications, ownership bypasses, secret leaks or fabricated gameplay results; required browser/multiplayer coverage is actually completed on appropriate projects. Complete account access and demo recording in the review flow before submitting. The corpus and manifest cases start unrun; prior historical CLI/MCP smoke tests do not validate this newly installed package.

## Preparation checks actually run — 28 October 2026

| Check | Observed result |
| --- | --- |
| Skill-creator quick validator | All three SKILL.md files valid |
| Skill dependency YAML parsing | Three files parse; MCP endpoint and transport present |
| Package integrity/boundary tests | 9 passed, including reproducible ZIP contents and forbidden embedded authorization header |
| Portable plugin + MCP manifests | Both validated against the JSON Schemas downloaded from their declared agent-plugins.org URLs |
| Review tool names | Checked against 12 actual MCP registrations; exactly 5 positive + 3 negative review cases |
| Public OAuth discovery | Advertises MCP resource, read/publish/offline scopes, DCR registration endpoint and PKCE S256 |
| Installed ChatGPT skill activation / behavioral corpus | not_run — proposed scenarios only |
| Browser gameplay / two-player test of this package | not_run |
| Reviewer account / demo recording / portal import | not_run |

External portable schemas don't validate the contents of OpenAI-specific extension metadata; portal import/review remains a separate check. No game was uploaded or published in these package-preparation checks. Package ZIP and its current SHA-256 are printed by the build command; changes to instructions/metadata require rebuilding it.

## Discovery evaluation added — 29 October 2026

Evaluate recognition with Flumen installed/connected and user outcome prompts that omit its brand: browser-game playable link, interactive model rotation/zoom, and a shared 3D visualization. Include no-deploy modeling and explicitly chosen-other-provider prompts as negative cases. Read SKILL.md without prior chat; record whether the right workflow and real tools were selected, not simply whether the model repeated a keyword. A raw model must become a browser viewer before claiming successful hosting.

Measure correct selections on relevant prompts, unwanted activations on negative prompts, successful ready/public URLs, and actually observed interactions separately. All six new discovery cases are proposed and unrun; package checks and metadata validation do not establish model-selection quality or browser support.
