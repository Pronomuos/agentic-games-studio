# Flumen v3 preview

## Product direction

Flumen gives personal interactive creations a home and a stable link to share with friends. Creations include models, gardens, small experiments, places, atmosphere, and games. Games remain a supported type rather than the definition of the product.

- `/`: Instagram-inspired social feed with author identity, generous descriptions, large covers, likes, notes, saving, and sharing. No stories row.
- `/friends`: legacy link redirected to `/`; Following is removed from navigation and feed tabs.
- `/explore`: YouTube-inspired three-column discovery grid with type filters and creator bylines.
- `/@demo-player`: the mock owner's profile, with a banner, editable name/bio, creation collection, and curated collections.
- `/saved`: browser-local bookmarks, persisted across reloads. Private creations are shown only for their owner.
- `/worlds/:gameId/:slug?`: direct creation entry, with a landscape 16:9 viewport, an icon-only fullscreen control, the description above the player and comments below it. Fullscreen fills the display by resizing the same iframe, preserving the running game document; games adapt their canvas, camera and UI to the new viewport.
- `/games/:gameId/:slug?`: compatible entry for existing links.
- `/play`: legacy links redirect to the unified creation page or Explore/Saved.

Desktop cards expand on hover after a short delay. Clicking or keyboard activation also opens the preview. Escape, the close button, and clicking outside dismiss it. Expanded cards stay inside the viewport and use scrolling when necessary. On touch devices the same information opens by tapping.

The wordmark is plain lowercase `flumen`, without a mark or arrow. The mock avatars deliberately mix a person, a character, an abstract planetary illustration, and creation artwork.

## Run

```sh
pnpm --filter @flumen/mock-data build
pnpm --filter @flumen/web dev:mock
```

Default web address: `http://localhost:5175`. The preview started in this session binds to `http://127.0.0.1:5175`.

Mock data is enabled explicitly by `apps/web/.env.mock`. The normal production build uses the existing API rather than including mock fixtures.

## Implementation boundaries

The database/API retain their existing `Game` contract. The public interface speaks about creations; optional summaries enrich the mock presentation; creation kinds are derived from saved categories without a database migration.

Profile editing, following, likes, and comments use the existing API contracts and have matching mock handlers. Mock data resets on reload. Bookmark storage is local to the browser. Curated collections and profile banners are seeded preview data; collection editing and profile banner uploads are not implemented; creation covers can be supplied through Publish. Visibility uses existing public/unlisted/private values; a friends-only permission system is not simulated.

The new sample creations are preview scenes, not complete products. Pocket orbits and the tiny island include simple generated canvas scenes. The botanical garden, ship, and atmosphere previews use cover art and points of interest. The garden text describes an intended narrated experience; there is no generated celebrity voice or recorded narration.

Previous uncommitted work from `feat/x-game-player` was preserved in the stash `Before platform v3 discussion: feat/x-game-player 2026-10-18`. The v3 changes are in the working tree on `main`.

## Validation

- `pnpm --filter @flumen/mock-data build`
- `pnpm --filter @flumen/web build`
- `pnpm --filter @flumen/web exec vite build --mode mock`
- `node --import tsx --test tests/platform-worlds.test.ts tests/platform-studio.test.ts tests/platform-comments.test.ts tests/platform-assets.test.ts`
- Chrome checks for desktop, 390px mobile, and 320px layouts; hover/tap/Escape; clipboard; persistent bookmarks; profile editing; collections; feed likes/comments; Explore filters; creation entry and About panel. No page errors or failed asset requests.

## Artwork provenance and prompts

Creation artwork and the fictional Max avatar were generated with the built-in ImageGen tool. Original generated PNGs remain under `/Users/maksim/.codex/generated_images/01a14ebd-3d13-7340-82a2-2be002a7919d`. Selected images were copied and encoded as JPEGs inside the project; no runtime generation or image API is required.

Selected assets are in `/Users/maksim/Documents/Codex/flumen-games/packages/mock_data/assets/worlds/`:

- `botanical-garden.jpg`
- `ship-study.jpg`
- `night-drive.jpg`
- `orbit-room.jpg`
- `rainy-window.jpg`
- `max-avatar.jpg`

`pocket-orbits.svg` and `tiny-island.svg` are simple code-authored vector illustrations, intentionally demonstrating the smaller experiences people can create. Other fictional profiles reuse existing mock artwork for character and creation avatars.

Prompt for the garden and night-drive images:

> Use case: stylized-concept. Asset type: landscape thumbnail artwork for a personal interactive 3D creation in the flumen web application. Generate a single full-bleed 16:9 landscape artwork. [SCENE] Style: polished real-time 3D environment screenshot, sophisticated indie scene, detailed materials, gentle cinematic lighting, atmospheric and inviting, coherent uncluttered composition. Image only: absolutely no text, no letters, logos, borders, watermarks, UI, collage, frame or browser. Fill the entire image. Keep main subject readable at small card size.

Scenes:

- Garden: A tiny lush Mediterranean garden overlooking a calm sea, warm late-afternoon sunlight through an old tree, little path, terracotta pots, flowers and an inviting wooden chair. Quiet intimate place, no people.
- Night drive: A rear view of a small dark vintage sports car on a coastal city road at night in gentle rain, amber streetlights and distant blue city lights reflecting on wet pavement. Calm meditative drive, no traffic.

Prompt for the ship, orbit room, and rainy window:

> Use case: stylized-concept. Asset type: production thumbnail for a personal interactive creation in the flumen app. Create a single full-bleed landscape 16:9 image. [SCENE] Polished real-time 3D environment render, cinematic lighting, detailed materials, peaceful and sophisticated indie experience. Keep subjects readable at thumbnail size. Absolutely no text, letters, logos, UI, borders, collage or watermarks.

Scenes:

- Ship: A magnificent meticulously detailed wooden three-masted exploration sailing ship floating on a still dark teal ocean, close three-quarter side view showing the deck, intricate ropes, sails and rigging. A beautiful interactive 3D museum model with warm soft museum lighting and atmospheric blue distance. No people.
- Orbit room: A cozy modern living room at night with a beautiful miniature solar system floating above a low circular table, glowing golden sun and elegant orbital rings, planets, dark wooden shelves, window facing the stars. Warm atmospheric lamps. No people.
- Rainy window: An intimate cozy room looking through a big rain-streaked window onto an old European street in blue twilight, warm table lamp, a mug, open notebook and sleepy cat by the window. Peaceful ambience. No people.

Avatar prompt:

> Use case: photorealistic-natural. Asset type: fictional profile avatar in the flumen web application. One square, natural candid photographic head-and-shoulders portrait of a friendly young man with slightly wavy medium-brown hair and light stubble, relaxed olive overshirt, warm natural daylight, muted soft landscape background. Friendly everyday person, not an influencer or glossy fashion shoot. Face centered with comfortable margin for a circular crop, subtle film-like softness, realistic skin texture. No text, border, collage, logos or watermark.

## Comments below the creation

The third comments concept is implemented on both `/worlds/:gameId/:slug?` and the compatible `/games/:gameId/:slug?` route. A compact author/title header sits above a wide creation viewport. The description appears before the viewport; reactions and a normal document-flow comments section are below it. The creation can expand to fullscreen independently of the conversation.

Comments use the existing API: a multiline composer above the discussion, newest/top sorting, threaded replies, comment likes, editing and soft deletion of one's own comments, and a subtle Author badge. Signed-out visitors can read and sign in to participate. Private creations show an explanatory state instead of calling comment endpoints that do not support private discussion. Failed loads have a retry action, failed sends retain the draft and use a stable request ID to avoid duplicate submissions.

The mock ship and garden include relevant sample conversations with mixed avatars and an author reply. Browser checks cover desktop, 390px and 320px layouts, fullscreen, posting, replies, likes, sorting, editing, deleting while retaining replies, navigation between creations, and signed-out/private states.

## Workspace

The author area is now called **Workspace**. Its canonical routes are `/workspace`, `/workspace/worlds/:gameId`, and `/workspace/publish`; existing `/studio` and `/studio/games/:gameId` links redirect and preserve the detail tab query.

The index uses a list of owned creations with cover, description, visibility, update date, copy-link and edit actions. All/Published/Drafts filters are reflected in the URL. Recent visitor notes appear alongside the list.

A selected creation has three tabs:

- **Overview:** visits, estimated unique people, average active time, return percentage, a visits chart, 7/30-day selector, recent comments, and description. There is no referral-source section.
- **Details:** live card preview, editable title, description and visibility, save feedback, creation link, and the existing permanent-delete action with a native confirmation dialog. Changing tabs retains unsaved fields. A cover is replaced through the publishing flow rather than an unsupported browser upload.
- **Comments:** the same threaded comments UI as the public creation, including replies and an Author badge.

`Publish update` opens instructions for the existing Games Upload CLI using `--game <world-id>`, preserving the creation identity and comments. The user selects public/unlisted visibility for the next publish; no upload or deployment is falsely claimed. The CLI supports `--thumbnail <path>` for cover updates.

Mock detail responses include deterministic 30-day sample metrics and 7/30-day audience summaries. Visit totals match the chart; people, active time and returning percentages are calculated from synthetic visitor events. Private/unpublished sample creations have zero metrics. A visible Preview data note identifies these figures.

The production interface reads existing daily launch counts from `/api/studio/games/:id`. Unique people, active time and return visits remain explicitly unavailable until telemetry is implemented. No mock numbers are substituted in normal API mode. The existing game DTO additionally exposes `updatedAt` for the list.

Validation: web build, mock-data build, platform API typecheck, and 12 tests covering Workspace metrics, period filtering, metadata/visibility, draft protection, studio lifecycle, profiles, and comments. Browser checks cover the full list/detail/edit/comment workflow, copied links and publish instructions, legacy redirects, guest protection, and 390px/320px layouts.

## Notifications

The selected first notification concept is implemented at `/notifications`: a compact inbox with creation covers, mixed avatars, comment excerpts, All/Unread/Comments filters, and Today/Yesterday/Earlier groups. Pale coral backgrounds and dots distinguish unread entries. Likes on the same creation and local date form one row. Sidebar and account-menu badges share the inbox state. On mobile, Notifications is accessible through the account menu.

Opening an entry marks its underlying notifications as read; its dot can also mark it without navigation. Mark all as read persists through the API. Comment links focus the exact reply; Reply opens the root comment's reply composer. Loading, empty, unavailable-creation, deleted-comment, and retry states are supported. The inbox shows the latest 50 items and discloses that limit when older entries exist. Window focus refreshes the inbox; live push is not implemented.

The production API adds visible creation metadata and available comment excerpts, protecting creations that have since become private. New creation likes emit deduplicated notifications, excluding one's own likes. Before running the updated production API against an existing database, apply the normal platform migrations (`pnpm db:migrate:platform`); `0010_world_like_notifications.sql` adds the new enum value. A live database migration was not run for this mock preview.

Mock notifications link to the actual ship/garden conversations and orbit-world likes. Web build, API type checks, and all 16 focused contract tests pass. Browser checks cover filters, grouping, selective/all read, exact-comment navigation and replies, keyboard tabs, failed loads/writes with retry, sign out, and 320/390/768/1024px layouts.

Concepts used the built-in image tool with the selected Workspace image as a style reference. Prompt direction: “High-fidelity Flumen desktop notification inbox, white UI, lowercase flumen wordmark, coral Publish, no Following or Stories; compact rows grouped Today/Yesterday, mixed ghost/planet/robot avatars, creation thumbnails, comment quotes, Reply/View conversation actions, All/Unread/Comments tabs, and pale coral unread state.” Selected preview: `exec-d8683cc5-183d-4abc-a42c-098d6b1db43c.png`. Other alternatives explored contextual cards and a feed-side panel.

## Complete v3 screen refresh

The remaining sign-in and connection screens now use white dialogs/cards, the Flumen wordmark, coral actions, and plain creation-oriented text. Device consent displays all requested permissions, including editing and publishing. Native dialogs support Escape, focus containment, and focus restoration. The mock device flow uses codes A7K2-L9V3 and FLUMEN-DEMO for review; actual Google sign-in still uses the configured authentication provider.

Publish now has source/context/share steps, a live card preview, title/description/category, optional image cover, and public/link-only visibility. Link-only is the default for new creations. ZIP files are checked for a root index.html before upload, then hashed and sent through the existing publication lifecycle. Browser uploads are limited to 250 MB; PNG/JPEG/WebP covers to 5 MB. AI instructions remain available. Workspace's update dialog also links to this flow for uploading an updated build while preserving the creation ID and comments.

The production browser transport uses cookie-authenticated /api/studio/publish and /api/studio/games/:id/publish endpoints; CLI token scopes stay on /api/games-upload. Both share the same worker queue, publication status, archive transport, and thumbnail storage. Inputs are validated before a browser draft is created; retries keep their attempt key and target creation. The local archive route checks the publication generation, and cross-origin writes are restricted. Local storage and direct object-storage uploads use the existing pipeline. This session exercised mock publication, not a live database/worker or object-storage deployment. In preview mode the uploaded ZIP is not executed: the new creation uses the generic mock creation scene and resets on reload.

Search returns independent public profile results alongside creation results, with All/Creations/People filters, pagination, empty/retry states, and a single mobile search field. Three additional mock creations demonstrate neutral leaf/cube/orbit placeholders. Technical template labels in the mock catalog have personal titles and descriptions. Real creation kinds are derived from the saved category.

Feed comments reuse the creation conversation component, including author badges, reply threads, likes, edits, deletion, and posting. The feed shows two root threads and a link to the complete conversation. All comments use consistent terminology.

Old /?game= and /play?game= links now lead to /worlds/:id, preserving comment parameters and the fragment. Browse links map to Explore/Saved. The old clip player is no longer mounted, and its styles are no longer imported. A pre-existing legacy build-validator failure for Vite ./assets references was corrected to match the current platform worker's normalization, retaining path traversal validation.

Validation: web production build and platform API type checks pass. The focused refresh/social/workspace suites and publishing-state suite pass 28 tests; CLI and upload regression suites pass another 18 tests, with two live database integration cases skipped. Browser checks cover new and updated mock publications, link preservation, archive validation, cover preview, people/creation search, device allow/cancel/error states, threaded feed comments, sign-in dialog, legacy links, Workspace, Notifications, keyboard navigation, and mobile layouts.


## Three publishing methods

The final selected layout follows the user's attached reference image: a full-width pale coral AI assistant hero with Copy instructions for AI, expandable instructions and a lightweight vector document/assistant/garden illustration. ZIP and Link cards are visible together directly below. There is no method rail or method-switching step. Existing Publish wording is retained and user-facing copy describes creations.

ZIP uploads retain archive validation and the existing context/share steps. HTTPS links use the same context, cover and visibility form; /api/studio/publish/link stores the original source address and creates a normal Flumen creation page. No server-side fetch or migration of the external website occurs. Updates preserve the creation ID and comments. Cookie authentication, origin restrictions, metadata validation, retry keys, ownership checks and publish generation locking also apply to linked publications. No schema migration is required for link publishing. After launch, Open in new tab provides access to sites that restrict iframe embedding.

The agent instructions retain the actual installed CLI package and command names for compatibility. Preview data resets on reload; external linked creations retain their real source address within the preview session. The live database/worker was not exercised. Validation: production web build, API typecheck, 21 focused tests, and Chrome checks for all three methods, clipboard/manual fallback, ZIP and HTTPS errors, link-only visibility, creation launch, updates keeping the same ID, and 320/390px layouts.


## One creation and its author story

For you and Explore now follow the two selected reference images. The feed shows author, title, generous personal text, a single landscape cover with Open creation, creation reactions, and a real comment excerpt. Expanding comments uses the same creation conversation component. Explore uses three columns on desktop, with title, creator and the beginning of that same author text always visible; hover, click or keyboard activation reveals the full story and opening/sharing actions. The preview reuses the same DOM content rather than duplicating a creation card. It stays within the viewport, supports Escape/outside dismissal and touch, and preserves space in the grid. Mobile Explore uses one column for readable stories.

Both views continue using the existing creation API entity and /worlds/:id link. No post model or second description was introduced. The legacy optional summary is ignored by the current presentation; Workspace also derives its excerpts from the author description. Likes use a shared viewer/world state and the existing creation reaction endpoint, and comment totals are refreshed from the same creation detail. Mock examples include a garden, ship model, planetary room, rainy room, simple island and experiments, with mixed ghost/planet/robot/human avatars. Existing private and unlisted creations retain their visibility.

Recently opened records actual interactive launches on this device, scoped to the current viewer. It stores only creation IDs and visit times, resolves current creation access through the API, skips unavailable creations, and has an honest empty state. It is not fabricated activity or cross-device history.

Validation: mock-data build, production web build and 24 focused contract tests pass. Chrome checks cover identical stories across feed/discovery/detail, shared likes, threaded comments and posting, sharing, bookmarks, filters, recent launches and reload persistence, hover and keyboard previews, and layouts at 1536/1024/768/390/320px with no page errors. Browser checks use mock mode; no live database deployment was performed.

## Verification against the real platform (2026-10-19)

The v3 branch was checked against a new disposable PostgreSQL 16 database and Redis 7 instance, with the actual API, publishing worker, CLI and web app in non-mock mode. Tests used local storage, loopback URLs and synthetic accounts; no production database or external account was changed.

Issues found and fixed:

- Search used PostgreSQL's `similarity()` without installing its extension on a fresh database. Migration `0011_search_trigrams.sql` installs `pg_trgm`. Apply platform migrations before deploying these changes.
- Profile ownership and private saved-creation filtering compared product user IDs with Better Auth IDs. They now use the viewer's product profile ID; own-profile editing and published private/unlisted creations work with real accounts.
- For you and Explore ignored feed cursors after the first 24 entries. Both now offer More creations with deduplication, error/retry handling and stale-request protection.
- The creation page refetches access when the authentication session changes.

Checks passed:

- `pnpm build:platform`: API, worker, CLI, database/shared packages and production web build.
- `node --import tsx --test tests/*.test.ts`: 79 passed, 2 unrelated optional/legacy suites skipped.
- CLI/upload/environment regression suites: 26 passed, 2 legacy database cases skipped. The current platform lifecycle was exercised separately with the live integration suite.
- `tests/platform-live.test.mjs`: 7 passed (suite plus six scenarios), using real HTTP, sessions, PostgreSQL, Redis and worker processing. It verifies source validation, link publishing and idempotency, ownership, reactions, threaded/idempotent comments, notifications, ZIP processing, bad-update preservation, search, metrics, private access and paginated feeds.
- Chrome against the real web app: owner-profile editing, private creations, agent device approval and scoped token, ZIP with cover, artifact launch, saving, comments, people search, Workspace/Notifications, and 320px layouts. Real For you/Explore loaded more than 24 creations without duplicates.
- Actual agent CLI: authenticated source publication, successful build and artifact serving, plus intentional source-build failure preserving the working artifact and returning its build log.
- Existing mock-browser checks still pass at 1536/1024/768/390/320px.

To rerun the live integration suite, start an API and worker with the same isolated database, Redis and storage settings, then run:

```sh
RUN_PLATFORM_LIVE=1 node --env-file=/absolute/path/to/test.env --test tests/platform-live.test.mjs
```

The test refuses a database whose name does not contain `flumen_test`, and refuses a non-loopback API. It creates and cleans up its own synthetic users. SMTP delivery, Google sign-in, production R2/CORS and E2B remote builds were not exercised; local source builds were. Load testing and a production deployment were outside this check.
