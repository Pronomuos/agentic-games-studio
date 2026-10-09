import { cp, mkdir, stat } from "node:fs/promises";
import { basename, join } from "node:path";
import { randomUUID } from "node:crypto";
import postgres from "postgres";

const selected = process.argv.slice(2).filter((value) => !value.startsWith("--"));
if (!selected.length) throw new Error("Usage: pnpm import:platform:legacy <game-id> [game-id ...]");
const legacyUrl = process.env.DATABASE_URL;
const platformUrl = process.env.PLATFORM_DATABASE_URL;
if (!legacyUrl || !platformUrl) throw new Error("DATABASE_URL and PLATFORM_DATABASE_URL are required");
const legacyRoot = process.env.LEGACY_RELEASES_ROOT ?? join(process.cwd(), "data/releases");
const targetRoot = process.env.PLATFORM_LOCAL_RELEASES_ROOT ?? join(process.cwd(), "data/platform-releases");
const playBase = (process.env.PLATFORM_PLAY_BASE_URL ?? "http://localhost:3200/platform-assets").replace(/\/$/, "");
const source = postgres(legacyUrl, { max: 1 }); const target = postgres(platformUrl, { max: 1 });
const uid = "usr_flumen_classics"; const authId = "auth_flumen_classics";
try {
  await target.begin(async (tx) => {
    await tx`insert into platform_auth_users (id,name,email,email_verified) values (${authId},'Flumen Classics','classics@internal.flumen',true) on conflict do nothing`;
    await tx`insert into platform_users (id,auth_user_id) values (${uid},${authId}) on conflict do nothing`;
    await tx`insert into platform_profiles (user_id,handle,display_name,bio) values (${uid},'flumenclassics','Flumen Classics','Избранные игры ранней эпохи Flumen.') on conflict do nothing`;
  });
  for (const sourceGameId of selected) {
    if ((await target`select 1 from platform_legacy_imports where source_game_id=${sourceGameId}`).length) { console.log(`Skip ${sourceGameId}`); continue; }
    const rows = await source`select g.*, r.artifact_url from games g join game_releases r on r.id=g.live_release_id where g.id=${sourceGameId} and g.published=true`;
    const game = rows[0]; if (!game) { console.warn(`Missing published game ${sourceGameId}`); continue; }
    const gameId = `game_${randomUUID().replaceAll("-", "")}`;
    const sourceName = basename(new URL(game.artifact_url, "http://legacy.local").pathname.replace(/\/index\.html$/, ""));
    const sourceDirectory = join(legacyRoot, sourceName); await stat(sourceDirectory);
    const artifactPrefix = `games/${gameId}/1`;
    const destination = join(targetRoot, artifactPrefix); await mkdir(join(targetRoot, "games", gameId), { recursive: true }); await cp(sourceDirectory, destination, { recursive: true, errorOnExist: true });
    const artifactUrl = `${playBase}/${artifactPrefix}/index.html`;
    const engine = game.engine === "unity" ? "unity_web" : game.engine === "godot" ? "godot_web" : "html5";
    await target.begin(async (tx) => {
      await tx`insert into platform_games (id,owner_id,title,slug,category,engine,visibility,thumbnail_url,artifact_url,artifact_prefix,publish_generation,publish_status,publish_engine,publish_updated_at,published_at) values (${gameId},${uid},${game.title},${game.title.toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"") || "game"},${game.category ?? "other"},${engine},'public',${game.thumbnail_url},${artifactUrl},${artifactPrefix},1,'ready',${engine},now(),now())`;
      await tx`insert into platform_legacy_imports (source_game_id,target_game_id) values (${sourceGameId},${gameId})`;
    });
    console.log(`Imported ${sourceGameId} -> ${gameId}`);
  }
} finally { await source.end(); await target.end(); }
