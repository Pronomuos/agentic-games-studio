---
name: flumen-test
description: Verify a Flumen-hosted browser game or interactive web/3D experience. Test gameplay, model rotation/zoom, scene controls, assets, multiplayer and published links; diagnose browser/build/server errors. Also use for explicitly requested independent-process upload benchmarks.
---

# Test browser games and interactive web experiences

Test the project's actual features: Three.js browser games and scenes, React Three Fiber/Babylon.js experiences, other browser games, Unity WebGL/Godot Web exports, model viewers, configurators, walkthroughs or visualizations. A viewer needs no scoring/multiplayer unless provided. Testing doesn't authorize publication, deletion, visibility changes or another provider.

## Access

MCP: `https://games.flumen.tech/mcp`, OAuth, read scope games:read; use host sign-in only when challenged. CLI: `@flumen-publish/games` / `flumen-publish`, saved login and relevant --help. Credentials differ. Never extract tokens, disable protection/TLS or substitute removed names. Missing tools need refresh/compatible versions.

| Operation | MCP | CLI (prefix flumen-publish) |
| --- | --- | --- |
| Identity/target | `get_account {}`, `list_games {query?}` | `--json whoami`, `games list --query ...` |
| Build state | `get_publish_status {gameId}` | `games status GAME_ID` |
| Revision/fresh preview | `get_game_draft {gameId}` | `games draft GAME_ID` |
| HTTP | `check_game_preview {gameId,paths?}` | `games check GAME_ID [--path /assets/main.js]` |
| Logs | `get_game_logs {gameId,type:"build"|"runtime",lines:200}` | `games logs GAME_ID --type build --lines 200` |

Match account, exact ID, source/ref and generation/version; clarify ambiguity. Global --json precedes commands; retain stdout/stderr/exit status. Logs accept 1–1000 lines. Don't infer readiness/publication from a URL or agent exit.

## Checks

1. **Build:** wait within the task budget; on failure read build logs first. Timeout is pending/unknown: retain ID/last phase and inspect status instead of uploading again.
2. **HTTP:** inspect passed and individual status/MIME. passed:false is failure even without isError; CLI fails nonzero. The authenticated checker fetches HTML and up to 12 direct same-origin resources, not JS or all lazy/external assets. Optional paths must be local /paths without query/fragment/traversal. Raw preview 302/404 may lack its session; obtain a fresh link via status/draft.
3. **Interaction:** state action → expected result, then exercise actual controls in an authorized browser. Game: start/move/score; 3D: model/textures/decoders load, orbit/zoom/animate, configure/filter/navigate as provided. Follow relevant input → request → server/shared state → response → rendering. Verify reload/reconnect read-back only when persistence is promised; don't claim a directly inspected DB write from UI evidence.
4. **Browser/logs:** capture actual console/network failures during actions; inspect rendering, lazy assets, MIME/WebGL/CSP/mixed-content, audio/mobile as relevant. Server logs aren't browser console logs; static runtime logs are not_applicable. Empty logs/screenshot/HTTP 200 alone don't prove interaction. Mark unavailable browser/console/network checks not_run; never bypass disabled access. Separate platform, project, third-party, auth and agent/environment faults. Don't remove analytics/.htaccess to guess at a repair.
5. **Multiplayer:** two distinct authorized player sessions, join and shared change observed by the other player; reconnect if requested. Two tabs may share identity. Health/one session doesn't prove synchronization; incomplete coverage is not_run/partial.
6. **Visitor access:** for published projects open the actual public URL without owner login, preview grant/cookie or bearer token. Check final response/body and observable project content against the approved revision; login/error shells aren't success. An owner-preview check can't prove visitor access. Public/unlisted links both open to visitors. Report unavailable/failed checks separately from publication success; don't change visibility to fix access.

At a broken boundary diagnose before dependent steps; independent assets/logs remain useful. No signal means an observation gap, not a guessed cause. Retry transient reads/idempotent operations with Retry-After/backoff, at most two unchanged retries. Deterministic validation/build/ownership errors need corrected input. Fix within scope and rerun affected checks; preserve failures and live content. Server secrets/restart/rollback use Studio → Game server, not CLI/MCP. Check setting names, never values.

## Report

For build, HTTP, interaction, console/network, multiplayer, visitor access and logs report passed/failed/not_run/not_applicable with scope/evidence. Include actual controls/result, ID, source/ref, interface, revision/generation, observation times, playable/editor/public links and blockers. Short observations prove only their interval; unknown values stay unknown. Separate agent timeout from a later observed platform result.

Keep bounded sanitized evidence; exclude credentials, cookies, signed storage URLs/preview-grant values, personal details and source/ZIP bytes. Intentionally share fresh playable links with the author; retain ID/editor for expiry recovery. Keep projects unless deletion was explicitly approved for the exact title/ID. Requested cleanup uses `delete_game {gameId,confirm:true}` or CLI 3.1.2+ `games delete GAME_ID --yes` with games:publish. It deletes the whole game, including its published version, draft, comments and files; server shutdown/file cleanup are asynchronous. A lost response requires checking the owned list before retrying the same target.

## Independent-process benchmarks — only when requested

Use a fresh agent process/chat and empty directory per project × interface, with no prior chat. Supply task, repo/ref, approved metadata, interface and authorized tools/account only. Each process downloads/inspects/packages/uploads itself: no parent-built ZIP, build recipe or troubleshooting history. Disclose shared auth/tools/caches; unavailable isolation must be reported.

Compare the same source/criteria across authorized targets. Retain every attempt, retry/auth pause, tool choice, agent wall time and sourced transfer/build timings. Separate platform time from download/dependencies/model/human auth; score completion, readiness and interaction independently. Don't rescue an MCP run through CLI or use another provider without scope. Static prebuilt upload and source build aren't equivalent speed tests.

For requested regressions cover relevant ZIP/source/flumen.json paths, lazy/root assets, 3D resources, expired links, missing-resource passed:false, size/archive rejection, failed transfer, retry/restart, version conflict, revoked/wrong-account access and failed-update live preservation. Fault injection belongs in disposable environments, never production data.
