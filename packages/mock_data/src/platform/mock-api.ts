import { MOCK_CATALOG_GAMES } from "../catalog.js";
import {
  MOCK_CATALOG_OWNER,
  MOCK_CREATOR_DEFS,
  MOCK_DEMO_SESSION_USER,
  MOCK_DEMO_USER_ID,
  MOCK_GAME_DESCRIPTIONS,
  MOCK_LOCAL_DISPLAY,
  MOCK_LOCAL_PLAY_URLS,
  MOCK_SYNTHETIC_GAMES,
} from "./fixtures.js";
import type { Comment, Creator, Game, GameDetail, Profile, Session } from "./types.js";
import { createMockWorlds, MOCK_PROFILE_COVER, MOCK_WORLD_COLLECTIONS } from "./world-fixtures.js";
import { createDraftFixtures, type MockDraft } from "./draft-fixtures.js";
import { mockWorkspaceMetrics } from "./workspace-fixtures.js";

const CREATOR_BY_ID = new Map(MOCK_CREATOR_DEFS.map((c) => [c.id, c]));
const CREATOR_BY_HANDLE = new Map(MOCK_CREATOR_DEFS.map((c) => [c.handle, c]));

function creatorRef(id: string): Creator {
  const c = CREATOR_BY_ID.get(id)!;
  return { id: c.id, handle: c.handle, displayName: c.displayName, avatarUrl: c.avatarUrl ?? null };
}

function slugify(title: string) {
  return title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

function isoDaysAgo(days: number) {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d.toISOString();
}

function applyLocalBuildPresentation(game: Game): Game {
  const playUrl = MOCK_LOCAL_PLAY_URLS[game.id];
  const display = MOCK_LOCAL_DISPLAY[game.id];
  if (!playUrl && !display) return game;
  const title = display?.title ?? game.title;
  return {
    ...game,
    title,
    slug: slugify(title),
    description: display?.description ?? MOCK_GAME_DESCRIPTIONS[game.id] ?? game.description,
    tags: [game.category, ...(playUrl ? ["local-build"] : ["demo", "mock"])],
  };
}

function buildGame(
  spec: {
    id: string;
    title: string;
    category: string;
    engine: string;
    thumbnailUrl: string | null;
    ownerId: string;
  },
  index: number,
): Game {
  const owner = creatorRef(spec.ownerId);
  return applyLocalBuildPresentation({
    id: spec.id,
    title: spec.title,
    slug: slugify(spec.title),
    description: MOCK_GAME_DESCRIPTIONS[spec.id] ?? "Demo game from the Flumen mock catalog.",
    category: spec.category,
    tags: [spec.category, "demo", "mock"],
    engine: spec.engine,
    visibility: "public",
    thumbnailUrl: spec.thumbnailUrl,
    playCount: 900 + index * 283,
    likeCount: 64 + index * 17,
    commentCount: 2 + (index % 5),
    publishedAt: isoDaysAgo(1 + (index % 12)),
    updatedAt: isoDaysAgo(index % 8),
    creator: owner,
  });
}

const catalogGames: Game[] = MOCK_CATALOG_GAMES.map((item, index) => {
  const ownerId = MOCK_CATALOG_OWNER[item.id] ?? MOCK_DEMO_USER_ID;
  return buildGame(
    {
      id: item.id,
      title: item.title,
      category: item.category,
      engine: item.engine,
      thumbnailUrl: item.thumbnailUrl,
      ownerId,
    },
    index,
  );
});

const syntheticPublic: Game[] = MOCK_SYNTHETIC_GAMES.map((item, index) =>
  buildGame(
    {
      id: item.id,
      title: item.title,
      category: item.category,
      engine: item.engine ?? "threejs",
      thumbnailUrl: MOCK_CATALOG_GAMES[item.thumbIndex]?.thumbnailUrl ?? null,
      ownerId: item.ownerId,
    },
    catalogGames.length + index,
  ),
);

const personalWorlds = createMockWorlds(creatorRef);
const ALL_WORLDS: Game[] = [...personalWorlds, ...catalogGames, ...syntheticPublic];
const ALL_PUBLIC_GAMES: Game[] = ALL_WORLDS.filter((game) => game.visibility === "public").sort(
  (a, b) => b.playCount - a.playCount || (b.publishedAt ?? "").localeCompare(a.publishedAt ?? ""),
);

function buildProfiles(): Record<string, Profile> {
  const profiles: Record<string, Profile> = {};
  for (const def of MOCK_CREATOR_DEFS) {
    profiles[def.handle] = {
      id: def.id,
      userId: def.id,
      handle: def.handle,
      displayName: def.displayName,
      avatarUrl: def.avatarUrl ?? null,
      bio: def.bio,
      followerCount: def.followerCount,
      following: def.followedByViewer,
      ...(def.id === MOCK_DEMO_USER_ID ? { coverUrl: MOCK_PROFILE_COVER, collections: MOCK_WORLD_COLLECTIONS } : {}),
      games: ALL_PUBLIC_GAMES.filter((g) => g.creator.id === def.id),
    };
  }
  return profiles;
}

let PROFILES: Record<string, Profile> = buildProfiles();

type StudioRow = Game & {
  artifactUrl: string | null;
  publish: { status: string; errorCode: null; errorMessage: null; buildLog: null };
};

const demoOwnedPublic = ALL_WORLDS.filter((g) => g.creator.id === MOCK_DEMO_USER_ID);
const dreamDraft = buildGame(
  {
    id: "mock-dream-draft",
    title: "Dream Draft",
    category: "other",
    engine: "threejs",
    thumbnailUrl: MOCK_CATALOG_GAMES[5]?.thumbnailUrl ?? null,
    ownerId: MOCK_DEMO_USER_ID,
  },
  99,
);
dreamDraft.visibility = "private";
dreamDraft.publishedAt = null;
dreamDraft.title = "A little something";
dreamDraft.slug = "a-little-something";
dreamDraft.description = "Just a few shapes for now. Exploring ideas…";
dreamDraft.summary = "An idea still taking shape.";
dreamDraft.thumbnailUrl = null;

const studioGames: StudioRow[] = [...demoOwnedPublic, dreamDraft].map((game) => {
  return {
    ...game,
    artifactUrl: game.visibility === "private" ? null : playUrlFor(game),
    publish: { status: game.id === "mock-dream-draft" ? "idle" : "ready", errorCode: null, errorMessage: null, buildLog: null },
    visibility: game.visibility,
  };
});

const mockDrafts = createDraftFixtures(ALL_WORLDS.find(g => g.id === "world-botanical-garden")!, ALL_WORLDS.find(g => g.id === "world-ship-study")!);
const gardenDraft = mockDrafts.get("world-cli-garden-draft")!;
studioGames.unshift({ ...ALL_WORLDS.find(g => g.id === "world-botanical-garden")!, id: gardenDraft.gameId,
  creator: creatorRef(MOCK_DEMO_USER_ID), visibility: "private", publishedAt: null, artifactUrl: null,
  publish: { status: "ready", errorCode: null, errorMessage: null, buildLog: null } });
const draftSeeds = structuredClone([...mockDrafts]);
let mockHydrated = typeof window === "undefined" || typeof indexedDB === "undefined";
let mockDb: IDBDatabase | null = null;
const hydrateDrafts = mockHydrated ? Promise.resolve() : new Promise<void>(resolve => {
  const request = indexedDB.open("flumen-world-drafts-v1", 1);
  request.onupgradeneeded = () => request.result.createObjectStore("state");
  request.onerror = () => { mockHydrated = true; resolve(); };
  request.onsuccess = () => { mockDb = request.result;
    const get = mockDb.transaction("state").objectStore("state").get("drafts");
    get.onsuccess = () => {
      const data = get.result as { drafts: [string, MockDraft][]; worlds: StudioRow[] } | undefined;
      if (data) {
        for (const [id, draft] of data.drafts) {
          if (draft.videoFile && draft.video) draft.video.url = URL.createObjectURL(draft.videoFile);
          if (draft.coverFile) draft.coverUrl = URL.createObjectURL(draft.coverFile);
          mockDrafts.set(id, draft);
        }
        for (const world of data.worlds) {
          const draft = mockDrafts.get(world.id);
          if (draft?.published) { world.previewVideoUrl = draft.video?.url; world.thumbnailUrl = draft.coverUrl; }
          const index = studioGames.findIndex(g => g.id === world.id);
          if (index >= 0) studioGames[index] = world;
        }
      }
      mockHydrated = true; resolve();
    };
    get.onerror = () => { mockHydrated = true; resolve(); };
  };
});
async function persistDrafts() {
  if (!mockDb) return;
  await new Promise<void>((resolve, reject) => {
    const tx = mockDb!.transaction("state", "readwrite");
    tx.objectStore("state").put({ drafts: [...mockDrafts], worlds: studioGames.filter(g => mockDrafts.has(g.id)) }, "drafts");
    tx.oncomplete = () => resolve(); tx.onerror = () => reject(new Error("draft_save_failed"));
  });
}
function mockDraftDto(d: MockDraft) { const { videoFile: _v, coverFile: _c, ...dto } = d; return structuredClone(dto); }
async function mockDraftAction(match: RegExpMatchArray, method: string, init?: RequestInit) {
  if (!mockSession) throw new Error("unauthorized");
  const world = studioGames.find(g => g.id === match[1] && g.creator.id === mockSession?.user.id);
  const d = mockDrafts.get(match[1]);
  if (!world || !d) throw new Error("not_found");
  const action = match[2];
  if (method === "GET" && !action) return mockDraftDto(d);
  const b = typeof init?.body === "string" ? JSON.parse(init.body) as { version: number; title?: string; description?: string; visibility?: "public" | "unlisted" } : null;
  const version = b?.version ?? Number(new Headers(init?.headers).get("X-Draft-Version"));
  if (d.version !== version) throw new Error("draft_conflict");
  if (action === "publish" && method === "POST") {
    if (!d.published) {
      if (!d.title.trim() || !d.previewUrl || d.buildStatus !== "ready") throw new Error("draft_incomplete");
      if (d.title.length > 100 || d.description.length > 5000 || !["public", "unlisted"].includes(d.visibility)) throw new Error("invalid_input");
      Object.assign(world, { title: d.title.trim(), description: d.description.trim(), summary: undefined, slug: slugify(d.title),
        thumbnailUrl: d.coverUrl, previewVideoUrl: d.video?.url ?? null, visibility: d.visibility, publishedAt: world.publishedAt ?? new Date().toISOString(),
        artifactUrl: d.previewUrl, updatedAt: new Date().toISOString() });
      d.published = true;
      await persistDrafts();
    }
    return { gameId: world.id, publicUrl: `/worlds/${world.id}/${world.slug}` };
  }
  if (d.published) throw new Error("draft_already_published");
  if (!action && method === "PATCH" && b) {
    if (b.title !== undefined && (typeof b.title !== "string" || b.title.length > 100) || b.description !== undefined && (typeof b.description !== "string" || b.description.length > 5000) || b.visibility !== undefined && !["public", "unlisted"].includes(b.visibility)) throw new Error("invalid_input");
    if (b.title !== undefined) d.title = b.title;
    if (b.description !== undefined) d.description = b.description;
    if (b.visibility) d.visibility = b.visibility;
  } else if ((action === "video" || action === "cover") && method === "PUT") {
    const file = init?.body;
    if (!(file instanceof Blob) || !file.size || file.size > (action === "video" ? 100 : 10) * 1024 * 1024) throw new Error("invalid_media");
    if (action === "video") {
      if (!["video/mp4", "video/webm"].includes(file.type)) throw new Error("invalid_video");
      const url = URL.createObjectURL(file);
      let duration: number;
      try { duration = await new Promise<number>((resolve, reject) => {
        const el = document.createElement("video"); el.preload = "metadata";
        const timer = setTimeout(() => { el.src = ""; reject(new Error("invalid_video")); }, 10000);
        el.onloadedmetadata = () => { clearTimeout(timer); const n = el.duration; el.src = ""; resolve(n); };
        el.onerror = () => { clearTimeout(timer); reject(new Error("invalid_video")); }; el.src = url;
      }); if (!Number.isFinite(duration) || duration <= 0 || duration > 60) throw new Error("invalid_video"); }
      catch (e) { URL.revokeObjectURL(url); throw e; }
      let name = new Headers(init?.headers).get("X-File-Name") ?? "preview"; try { name = decodeURIComponent(name); } catch { /* header text */ }
      d.videoFile = file; d.video = { name, duration, contentType: file.type, url };
    } else {
      if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) throw new Error("invalid_cover");
      d.coverFile = file; d.coverUrl = URL.createObjectURL(file);
    }
  } else throw new Error("not_found");
  d.version++; world.updatedAt = new Date().toISOString(); await persistDrafts(); return mockDraftDto(d);
}

const studioGamesSeed: StudioRow[] = structuredClone(studioGames);

let mockSession: Session = { user: MOCK_DEMO_SESSION_USER };

export function resetMockPlatformAuth() {
  mockSession = { user: MOCK_DEMO_SESSION_USER };
}

export function resetMockPlatformStudio() {
  studioGames.splice(0, studioGames.length, ...structuredClone(studioGamesSeed));
  mockDrafts.clear(); for (const [id, d] of structuredClone(draftSeeds)) mockDrafts.set(id, d);
  void persistDrafts();
  browserPublications.clear(); browserRequestKeys.clear(); nextBrowserPublication = 1;
}

const liked = new Set<string>();
const followingCreator = new Set<string>(MOCK_CREATOR_DEFS.filter((c) => c.followedByViewer).map((c) => c.id));
const playCounts = new Map([...ALL_WORLDS, dreamDraft].map((g) => [g.id, g.playCount]));
const likeCounts = new Map([...ALL_WORLDS, dreamDraft].map((g) => [g.id, g.likeCount]));
const profileFollowState = new Map(MOCK_CREATOR_DEFS.map((c) => [c.handle, c.followedByViewer]));

const MOCK_COMMENTS: Comment[] = [
  {
    id: "comment_mock_1",
    gameId: "mock-sky-rail-rumble",
    userId: "user_mock_1",
    parentId: null,
    body: "Great pace — want more levels!",
    likeCount: 4,
    replyCount: 1,
    editedAt: null,
    deletedAt: null,
    createdAt: isoDaysAgo(0),
    liked: false,
    author: { ...PROFILES["pixel-mira"], games: [] },
    replies: [
      {
        id: "comment_mock_1_r1",
        gameId: "mock-sky-rail-rumble",
        userId: MOCK_DEMO_USER_ID,
        parentId: "comment_mock_1",
        body: "Thanks! Next build is on the way via Games Upload CLI.",
        likeCount: 2,
        replyCount: 0,
        editedAt: null,
        deletedAt: null,
        createdAt: isoDaysAgo(0),
        liked: false,
        author: { ...PROFILES["demo-player"], games: [] },
        replies: [],
      },
    ],
  },
];

const commentThreads = new Map<string, Comment[]>();
const commentRequests = new Map<string, Comment>();
let nextCommentId = 1;

function commentsForGame(gameId: string) {
  const existing = commentThreads.get(gameId);
  if (existing) return existing;
  if (gameId.startsWith("world-")) {
    const ship = gameId === "world-ship-study";
    const garden = gameId === "world-botanical-garden";
    const owner = Object.values(PROFILES).find((profile) => profile.userId === gameById(gameId)?.creator.id) ?? PROFILES["demo-player"];
    const seed = (id: string, handle: string, body: string, hours: number, likes: number): Comment => ({
      id: `${gameId}_${id}`, gameId, userId: PROFILES[handle].userId, parentId: null, body,
      likeCount: likes, replyCount: 0, editedAt: null, deletedAt: null,
      createdAt: new Date(Date.now() - hours * 3_600_000).toISOString(), liked: false,
      author: { ...PROFILES[handle], games: [] }, replies: [],
    });
    const mira = seed("mira", garden ? "quiet-luna" : "pixel-mira", ship ? "I spent ten minutes looking at the ropes. Can we peek below deck? I'd love to see the engine room." : garden ? "The tree labels are such a lovely detail. Could we take a closer look at the olive tree?" : "I love that this is just a little place to be curious. What did you make first?", 2, 8);
    const reply = seed("author-reply", owner.handle, ship ? "That's next on my list. I want to make a little cabin." : garden ? "Absolutely. I'm adding a few little stories about the trees. That one will be first." : "It started with one small shape. Everything else grew from there.", 1, 4);
    reply.parentId = mira.id;
    mira.replies = [reply]; mira.replyCount = 1;
    const seeded = [mira,
      seed("luna", "quiet-luna", "The evening light makes this feel like a tiny holiday.", 4, 6),
      seed("leo", "neon-fox", ship ? "I could spend hours looking around this." : "Could you add a way to hide the labels? I'd love a clean view.", 6, 3),
    ];
    if (garden) {
      const question = seed("max-note", "demo-player", "Did you find the little pond?", 2, 1);
      const answer = seed("luna-reply", "quiet-luna", "I found it — the evening light is lovely.", 1, 2);
      answer.parentId = question.id; question.replies = [answer]; question.replyCount = 1;
      seeded.unshift(question);
    }
    commentThreads.set(gameId, seeded);
    return seeded;
  }
  const seeded = MOCK_COMMENTS.map((comment) => {
    const rootId = `${comment.id}_${gameId}`;
    return {
      ...comment,
      gameId,
      id: rootId,
      author: { ...comment.author },
      replies: comment.replies.map((reply) => ({
        ...reply,
        gameId,
        id: `${reply.id}_${gameId}`,
        parentId: rootId,
        author: { ...reply.author },
        replies: [],
      })),
    };
  });
  commentThreads.set(gameId, seeded);
  return seeded;
}

function findComment(commentId: string) {
  for (const [gameId, roots] of commentThreads) {
    for (const root of roots) {
      if (root.id === commentId) return { comment: root, gameId, root: null as Comment | null };
      const reply = root.replies.find((item) => item.id === commentId);
      if (reply) return { comment: reply, gameId, root };
    }
  }
  return null;
}

function mockCommentAuthor(): Profile {
  const base = PROFILES["demo-player"];
  return {
    ...base,
    id: mockSession?.user.id ?? base.id,
    userId: mockSession?.user.id ?? base.userId,
    displayName: mockSession?.user.name ?? base.displayName,
    games: [],
  };
}

type Notice = {
  notification: { id: string; type: string; gameId: string | null; commentId: string | null; readAt: string | null; createdAt: string };
  actor: { handle: string; displayName: string; avatarUrl: string | null } | null;
};

function seedNotifications(): Notice[] {
  const at = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
  const notice = (id: string, type: string, gameId: string, handle: string, minutes: number, read: boolean, commentId: string | null = null): Notice => ({
    notification: { id, type, gameId, commentId, readAt: read ? at(minutes) : null, createdAt: at(minutes) },
    actor: creatorRef(CREATOR_BY_HANDLE.get(handle)!.id),
  });
  return [
    notice("ntf_ship_comment", "game_comment", "world-ship-study", "pixel-mira", 12, false, "world-ship-study_mira"),
    notice("ntf_garden_reply", "comment_reply", "world-botanical-garden", "quiet-luna", 38, false, "world-botanical-garden_luna-reply"),
    notice("ntf_orbit_like_leo", "game_like", "world-pocket-orbits", "neon-fox", 60, false),
    notice("ntf_orbit_like_mira", "game_like", "world-pocket-orbits", "pixel-mira", 61, true),
    notice("ntf_orbit_like_luna", "game_like", "world-pocket-orbits", "quiet-luna", 62, true),
    notice("ntf_garden_comment", "game_comment", "world-botanical-garden", "quiet-luna", 1440, true, "world-botanical-garden_mira"),
    notice("ntf_ship_leo", "game_comment", "world-ship-study", "neon-fox", 1500, true, "world-ship-study_leo"),
  ];
}
let mockNotifications = seedNotifications();
export function resetMockPlatformNotifications() { mockNotifications = seedNotifications(); }

function notificationWithContext(item: Notice) {
  const world = item.notification.gameId ? gameById(item.notification.gameId) : null;
  const roots = world && world.visibility !== "private" ? commentsForGame(world.id) : [];
  const comment = roots.flatMap((root) => [root, ...root.replies]).find((row) => row.id === item.notification.commentId);
  return { ...item,
    world: world ? { id: world.id, title: world.title, slug: world.slug, thumbnailUrl: world.thumbnailUrl } : null,
    comment: comment && !comment.deletedAt && comment.body ? { id: comment.id, body: comment.body.slice(0, 300), parentId: comment.parentId } : null,
  };
}

function gameById(id: string) {
  const game = studioGames.find((g) => g.id === id) ?? ALL_WORLDS.find((g) => g.id === id);
  return game?.visibility === "private" && game.creator.id !== mockSession?.user.id ? undefined : game;
}

function playUrlFor(game: Game) {
  if (game.id.startsWith("world-")) {
    return `/mock-world.html?${new URLSearchParams({ title: game.title, scene: game.id, cover: game.thumbnailUrl ?? "" })}`;
  }
  return MOCK_LOCAL_PLAY_URLS[game.id] ?? `/mock-play.html?title=${encodeURIComponent(game.title)}`;
}

function toDetail(game: Game): GameDetail {
  const related = ALL_PUBLIC_GAMES.filter((g) => g.id !== game.id && g.category === game.category).slice(0, 4);
  return {
    ...game,
    playCount: playCounts.get(game.id) ?? game.playCount,
    likeCount: likeCounts.get(game.id) ?? game.likeCount,
    playUrl: "artifactUrl" in game && typeof game.artifactUrl === "string" ? game.artifactUrl : playUrlFor(game),
    liked: Boolean(mockSession) && liked.has(game.id),
    followingCreator: Boolean(mockSession && followingCreator.has(game.creator.id)),
    related: related.length ? related : ALL_PUBLIC_GAMES.filter((g) => g.id !== game.id).slice(0, 4),
  };
}

const FEED_PAGE_SIZE = 24;
const PLAY_FEED_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

function shuffleGames<T>(items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function parseFeedExclude(raw: string | null): Set<string> {
  if (!raw?.trim()) return new Set();
  return new Set(
    raw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  );
}

function feedPage(tab: string, exclude: Set<string>): { items: Game[]; nextCursor: string | null } {
  if (tab === "new") {
    const items = [...publicWorlds()]
      .sort((a, b) => Number(b.id.startsWith("world-")) - Number(a.id.startsWith("world-")) || (b.publishedAt ?? "").localeCompare(a.publishedAt ?? ""))
      .filter((g) => !exclude.has(g.id));
    return { items, nextCursor: null };
  }
  if (tab === "following") {
    const items = publicWorlds().filter((g) => followingCreator.has(g.creator.id) && !exclude.has(g.id)).sort((a,b) => (b.publishedAt ?? "").localeCompare(a.publishedAt ?? "") || b.id.localeCompare(a.id));
    return { items, nextCursor: null };
  }
  const cutoff = Date.now() - PLAY_FEED_WINDOW_MS;
  const pool = publicWorlds().filter((g) => {
    if (!g.publishedAt) return false;
    if (new Date(g.publishedAt).getTime() < cutoff) return false;
    if (exclude.has(g.id)) return false;
    return true;
  });
  const items = shuffleGames(pool).slice(0, FEED_PAGE_SIZE);
  const nextCursor = items.length === FEED_PAGE_SIZE && pool.length > items.length ? "more" : null;
  return { items, nextCursor };
}

function profileByHandle(handle: string): Profile | undefined {
  const key = handle.toLowerCase().replace(/^@/, "");
  const base = PROFILES[key];
  const def = CREATOR_BY_HANDLE.get(key);
  if (!base || !def) return undefined;
  return {
    ...base,
    following: Boolean(mockSession && (profileFollowState.get(key) ?? base.following)),
    followerCount: def.followerCount,
    games: [...new Map([...ALL_PUBLIC_GAMES, ...ALL_WORLDS, ...studioGames].map((g) => [g.id, g])).values()]
      .filter((g) => g.creator.handle === key && g.publishedAt && (g.visibility !== "private" || mockSession?.user.id === base.userId))
      .sort((a, b) => Number(b.id.startsWith("world-")) - Number(a.id.startsWith("world-"))).map((g) => ({
      ...g,
      playCount: playCounts.get(g.id) ?? g.playCount,
      likeCount: likeCounts.get(g.id) ?? g.likeCount,
    })),
  };
}

function parsePath(path: string) {
  const url = new URL(path, "http://mock.local");
  return { pathname: url.pathname, searchParams: url.searchParams };
}

/** Web dev only: `VITE_MOCK_STUDIO_EMPTY=true` in apps/web/.env.mock */
function studioEmptyPreviewEnabled() {
  if (typeof import.meta === "undefined") return false;
  const env = (import.meta as { env?: { VITE_MOCK_STUDIO_EMPTY?: string } }).env;
  return env?.VITE_MOCK_STUDIO_EMPTY === "true";
}

function studioListRow(game: StudioRow) {
  return {
    hasDraft: Boolean(mockDrafts.get(game.id) && !mockDrafts.get(game.id)!.published),
    previewVideoUrl: game.previewVideoUrl,
    summary: game.summary,
    experienceType: game.experienceType,
    id: game.id,
    title: game.title,
    slug: game.slug,
    description: game.description,
    category: game.category,
    tags: game.tags,
    engine: game.engine,
    visibility: game.visibility,
    thumbnailUrl: game.thumbnailUrl,
    artifactUrl: game.artifactUrl,
    publishedAt: game.publishedAt,
    playCount: playCounts.get(game.id) ?? game.playCount,
    likeCount: likeCounts.get(game.id) ?? game.likeCount,
    commentCount: game.commentCount,
    updatedAt: game.updatedAt,
    publish: game.publish,
  };
}

type BrowserPublication = { gameId: string; status: "uploading" | "processing" | "ready"; publicUrl: string | null; requestKey: string; generation: number; visibility: "public" | "unlisted" };
const browserPublications = new Map<string, BrowserPublication>();
const browserRequestKeys = new Map<string, string>();
let nextBrowserPublication = 1;
const mockDevices = new Map<string, string>([["A7K2-L9V3", "pending"], ["FLUMEN-DEMO", "pending"]]);
export function resetMockPlatformDevices() { for (const key of mockDevices.keys()) mockDevices.set(key, "pending"); }
function publicWorlds() {
  return [...new Map([...ALL_PUBLIC_GAMES, ...studioGames].map((world) => [world.id, world])).values()].filter((world) => world.visibility === "public" && world.publishedAt);
}

function handleAuth(pathname: string, method: string): unknown | undefined {
  if (pathname === "/api/auth/get-session" && method === "GET") {
    return mockSession;
  }
  if (pathname === "/api/auth/sign-out" && method === "POST") {
    mockSession = null;
    return null;
  }
  if (pathname === "/api/auth/sign-in/social" && method === "POST") {
    return { url: undefined };
  }
  return undefined;
}

export function mockPlatformApi<T>(path: string, init?: RequestInit): T | undefined {
  if (!mockHydrated) return hydrateDrafts.then(() => mockPlatformApi<T>(path, init)) as T;
  const draftMatch = path.split("?", 1)[0]!.match(/^\/api\/studio\/games\/([^/]+)\/draft(?:\/(video|cover|publish))?$/);
  if (draftMatch) return mockDraftAction(draftMatch, (init?.method ?? "GET").toUpperCase(), init) as T;
  const { pathname, searchParams } = parsePath(path);
  const method = (init?.method ?? "GET").toUpperCase();

  if (pathname === "/api/auth/device" && method === "GET") {
    if (!mockSession) throw new Error("unauthorized");
    const code = searchParams.get("user_code") ?? "";
    if (!mockDevices.has(code)) throw new Error("device_not_found");
    return { user_code: code, status: mockDevices.get(code), client_name: "Flumen Publish", scope: "games:read games:write games:publish offline_access" } as T;
  }
  if (["/api/auth/device/approve", "/api/auth/device/deny"].includes(pathname) && method === "POST") {
    if (!mockSession) throw new Error("unauthorized");
    const body = JSON.parse(String(init?.body ?? "{}")) as { userCode?: string };
    if (!body.userCode || mockDevices.get(body.userCode) !== "pending") throw new Error("device_not_found");
    mockDevices.set(body.userCode, pathname.endsWith("/approve") ? "approved" : "denied");
    return { ok: true } as T;
  }
  if (["/api/studio/publish", "/api/studio/publish/link"].includes(pathname) && method === "POST") {
    if (!mockSession) throw new Error("unauthorized");
    const body = JSON.parse(String(init?.body ?? "{}")) as { url?: string; title?: string; description?: string; category?: string; visibility?: string; requestKey?: string; sha256?: string; gameId?: string; thumbnailBase64?: string; thumbnailContentType?: string };
    const linked = pathname.endsWith("/link");
    let sourceUrl: URL | undefined;
    if (linked) { try { sourceUrl = new URL(body.url ?? ""); } catch { throw new Error("invalid_input"); } if (sourceUrl.protocol !== "https:" || sourceUrl.username || sourceUrl.password || (body.url?.length ?? 0) > 4096) throw new Error("invalid_input"); }
    if (typeof body.title !== "string" || !body.title.trim() || body.title.length > 100 || !/^[a-zA-Z0-9_-]{8,128}$/.test(body.requestKey ?? "") || (!linked && !/^[a-f0-9]{64}$/.test(body.sha256 ?? "")) || !["unlisted", "public"].includes(body.visibility ?? "")) throw new Error("invalid_input");
    if (body.description !== undefined && (typeof body.description !== "string" || body.description.length > 5000)) throw new Error("invalid_input");
    const existingId = browserRequestKeys.get(body.requestKey!);
    if (existingId) {
      const existing = browserPublications.get(existingId)!;
      return { ...existing, ...(existing.status === "uploading" ? { upload: { url: `/api/studio/games/${existing.gameId}/publish/archive`, method: "PUT", contentType: "application/zip", direct: false } } : {}) } as T;
    }
    let world = body.gameId ? studioGames.find((g) => g.id === body.gameId && g.creator.id === mockSession?.user.id) : undefined;
    if (body.gameId && !world) throw new Error("not_found");
    if (!world) {
      const id = `world-browser-${nextBrowserPublication++}`;
      world = { id, title: body.title.trim().slice(0,100), slug: slugify(body.title), description: "", summary: "", category: "other", tags: [], engine: "html5", visibility: "private", thumbnailUrl: null, playCount: 0, likeCount: 0, commentCount: 0, publishedAt: null, updatedAt: new Date().toISOString(), creator: creatorRef(mockSession.user.id), artifactUrl: null, publish: { status: "uploading", errorCode: null, errorMessage: null, buildLog: null } };
      studioGames.unshift(world);
    }
    Object.assign(world, { title: body.title.trim().slice(0,100), slug: slugify(body.title), description: body.description ?? "", summary: body.description?.split(/(?<=[.!?])\s/)[0] ?? "", category: body.category ?? "other", experienceType: ({nature: "Garden & nature", places:"Place to explore", objects:"Object or model", science:"Learn something", experiment:"Small experiment", arcade:"Game"} as Record<string,string>)[body.category ?? ""] ?? "Creation", thumbnailUrl: body.thumbnailBase64 ?? world.thumbnailUrl, updatedAt: new Date().toISOString() });
    world.publish.status = linked ? "ready" : "uploading";
    if (linked) { world.visibility = body.visibility as "unlisted" | "public"; world.publishedAt ??= new Date().toISOString(); world.artifactUrl = sourceUrl!.href; }
    const record: BrowserPublication = { gameId: world.id, status: linked ? "ready" : "uploading", requestKey: body.requestKey!, generation: (browserPublications.get(world.id)?.generation ?? 0) + 1, publicUrl: linked ? `/worlds/${world.id}/${world.slug}` : null, visibility: body.visibility as "unlisted" | "public" };
    browserPublications.set(world.id, record); browserRequestKeys.set(body.requestKey!, world.id);
    return { ...record, ...(!linked ? { upload: { url: `/api/studio/games/${world.id}/publish/archive`, method: "PUT", contentType: "application/zip", direct: false } } : {}) } as T;
  }
  const publicationMatch = pathname.match(/^\/api\/studio\/games\/([^/]+)\/publish(\/archive)?$/);
  if (publicationMatch) {
    if (!mockSession) throw new Error("unauthorized");
    const record = browserPublications.get(publicationMatch[1]);
    const world = studioGames.find((g) => g.id === publicationMatch[1] && g.creator.id === mockSession?.user.id);
    if (!record || !world) throw new Error("not_found");
    if (method === "PUT" && publicationMatch[2]) {
      if (record.status !== "uploading" || new Headers(init?.headers).get("X-Publish-Generation") !== String(record.generation)) throw new Error("publish_superseded");
      if (!(init?.body instanceof Blob) || !init.body.size) throw new Error("invalid_archive");
      record.status = "processing"; world.publish.status = "processing";
      return { ...record } as T;
    }
    if (method === "GET" && !publicationMatch[2]) {
      if (record.status === "processing") {
        record.status = "ready"; world.publish.status = "ready";
        world.visibility = record.visibility; world.publishedAt = new Date().toISOString(); world.artifactUrl = playUrlFor(world);
        record.publicUrl = `/worlds/${world.id}/${world.slug}`;
      }
      return { ...record } as T;
    }
  }

  const auth = handleAuth(pathname, method);
  if (auth !== undefined) return auth as T;

  if (pathname === "/api/feed" && method === "GET") {
    const tab = searchParams.get("tab") ?? "trending";
    if (tab === "following" && !mockSession) {
      throw new Error("unauthorized");
    }
    const exclude = parseFeedExclude(searchParams.get("exclude"));
    return feedPage(tab, exclude) as T;
  }

  if (pathname === "/api/search" && method === "GET") {
    const q = (searchParams.get("q") ?? "").trim().slice(0, 100).toLowerCase();
    const matches = publicWorlds().filter((g) => q && (g.title.toLowerCase().includes(q) || g.description.toLowerCase().includes(q) || g.creator.handle.includes(q) || g.tags.some((t) => t.includes(q))));
    const people = Object.values(PROFILES).filter((person) => q && [person.handle, person.displayName, person.bio].some((text) => text.toLowerCase().includes(q))).sort((a,b) => a.handle.localeCompare(b.handle));
    const offset = Math.max(0, Number(searchParams.get("cursor")) || 0);
    const peopleOffset = Math.max(0, Number(searchParams.get("peopleCursor")) || 0);
    return { items: matches.slice(offset, offset + 24), people: people.slice(peopleOffset, peopleOffset + 24).map((person) => ({ id: person.userId, handle: person.handle, displayName: person.displayName, avatarUrl: person.avatarUrl, bio: person.bio })), nextCursor: matches.length > offset + 24 ? String(offset + 24) : null, peopleNextCursor: people.length > peopleOffset + 24 ? String(peopleOffset + 24) : null } as T;
  }

  const creatorMatch = pathname.match(/^\/api\/creators\/([^/]+)$/);
  if (creatorMatch && method === "GET") {
    const profile = profileByHandle(decodeURIComponent(creatorMatch[1]));
    if (!profile) throw new Error("not_found");
    return profile as T;
  }

  const gameMatch = pathname.match(/^\/api\/games\/([^/]+)$/);
  if (gameMatch && method === "GET") {
    const game = gameById(gameMatch[1]);
    if (!game) throw new Error("not_found");
    return toDetail(game) as T;
  }

  const playsMatch = pathname.match(/^\/api\/games\/([^/]+)\/plays$/);
  if (playsMatch && method === "POST") {
    const id = playsMatch[1];
    playCounts.set(id, (playCounts.get(id) ?? 0) + 1);
    return { counted: true } as T;
  }

  const likeMatch = pathname.match(/^\/api\/games\/([^/]+)\/like$/);
  if (likeMatch && (method === "PUT" || method === "DELETE")) {
    if (!mockSession) throw new Error("unauthorized");
    const id = likeMatch[1];
    const game = gameById(id);
    if (!game) throw new Error("not_found");
    const base = likeCounts.get(id) ?? game.likeCount;
    if (method === "PUT" && !liked.has(id)) {
      liked.add(id);
      likeCounts.set(id, base + 1);
    }
    if (method === "DELETE" && liked.has(id)) {
      liked.delete(id);
      likeCounts.set(id, Math.max(0, base - 1));
    }
    return { liked: liked.has(id), likeCount: likeCounts.get(id) ?? base } as T;
  }

  const commentsMatch = pathname.match(/^\/api\/games\/([^/]+)\/comments$/);
  if (commentsMatch && method === "GET") {
    const gameId = commentsMatch[1];
    if (!gameById(gameId)) throw new Error("not_found");
    const roots = [...commentsForGame(gameId)];
    roots.sort((left, right) => searchParams.get("sort") === "new"
      ? right.createdAt.localeCompare(left.createdAt)
      : right.likeCount - left.likeCount || right.createdAt.localeCompare(left.createdAt));
    return roots as T;
  }
  if (commentsMatch && method === "POST") {
    const gameId = commentsMatch[1];
    if (!mockSession) throw new Error("unauthorized");
    const game = gameById(gameId);
    if (!game) throw new Error("not_found");
    const body = init?.body ? (JSON.parse(String(init.body)) as { body?: string; parentId?: string; clientRequestId?: string }) : {};
    const text = body.body?.trim();
    if (!text || text.length > 2_000) throw new Error("invalid_comment");
    const requestKey = body.clientRequestId ? `${mockSession.user.id}:${body.clientRequestId}` : null;
    const replay = requestKey ? commentRequests.get(requestKey) : null;
    if (replay) {
      if (replay.gameId !== gameId || replay.parentId !== (body.parentId ?? null) || replay.body !== text) {
        throw new Error("idempotency_conflict");
      }
      return replay as T;
    }
    const roots = commentsForGame(gameId);
    const parent = body.parentId ? roots.find((comment) => comment.id === body.parentId) : null;
    if (body.parentId && (!parent || parent.deletedAt)) throw new Error("invalid_parent");
    const row: Comment = {
      id: `comment_mock_created_${nextCommentId++}`,
      gameId,
      userId: mockSession.user.id,
      parentId: parent?.id ?? null,
      body: text,
      likeCount: 0,
      replyCount: 0,
      editedAt: null,
      deletedAt: null,
      createdAt: new Date().toISOString(),
      liked: false,
      author: mockCommentAuthor(),
      replies: [],
    };
    if (parent) {
      parent.replies.push(row);
      parent.replyCount += 1;
    } else {
      roots.unshift(row);
    }
    game.commentCount += 1;
    if (requestKey) commentRequests.set(requestKey, row);
    return row as T;
  }

  const commentLikeMatch = pathname.match(/^\/api\/comments\/([^/]+)\/like$/);
  if (commentLikeMatch && (method === "PUT" || method === "DELETE")) {
    if (!mockSession) throw new Error("unauthorized");
    const found = findComment(commentLikeMatch[1]);
    if (!found || found.comment.deletedAt) throw new Error("not_found");
    if (method === "PUT" && !found.comment.liked) {
      found.comment.liked = true;
      found.comment.likeCount += 1;
    }
    if (method === "DELETE" && found.comment.liked) {
      found.comment.liked = false;
      found.comment.likeCount = Math.max(0, found.comment.likeCount - 1);
    }
    return { liked: found.comment.liked, likeCount: found.comment.likeCount } as T;
  }

  const commentMatch = pathname.match(/^\/api\/comments\/([^/]+)$/);
  if (commentMatch && method === "PATCH") {
    if (!mockSession) throw new Error("unauthorized");
    const found = findComment(commentMatch[1]);
    const body = init?.body ? (JSON.parse(String(init.body)) as { body?: string }) : {};
    const text = body.body?.trim();
    if (!text || text.length > 2_000) throw new Error("invalid_comment");
    if (!found || found.comment.userId !== mockSession.user.id || found.comment.deletedAt) throw new Error("not_found");
    found.comment.body = text;
    found.comment.editedAt = new Date().toISOString();
    return found.comment as T;
  }
  if (commentMatch && method === "DELETE") {
    if (!mockSession) throw new Error("unauthorized");
    const found = findComment(commentMatch[1]);
    if (!found || found.comment.userId !== mockSession.user.id || found.comment.deletedAt) throw new Error("not_found");
    found.comment.body = null;
    found.comment.deletedAt = new Date().toISOString();
    return { deleted: true } as T;
  }

  const subscriptionMatch = pathname.match(/^\/api\/creators\/([^/]+)\/subscription$/);
  if (subscriptionMatch && method === "GET") {
    const profile = Object.values(PROFILES).find(p => p.userId === subscriptionMatch[1]);
    if (!profile) throw new Error("not_found");
    return { following: Boolean(mockSession && followingCreator.has(profile.userId)), subscriberCount: CREATOR_BY_HANDLE.get(profile.handle)?.followerCount ?? profile.followerCount } as T;
  }

  const followMatch = pathname.match(/^\/api\/creators\/([^/]+)\/follow$/);
  if (followMatch && (method === "PUT" || method === "DELETE")) {
    if (!mockSession) throw new Error("unauthorized");
    if (followMatch[1] === mockSession.user.id) throw new Error("cannot_follow_self");
    const id = followMatch[1];
    const profile = Object.values(PROFILES).find((p) => p.userId === id || p.id === id);
    if (!profile) throw new Error("not_found");
    const creatorId = profile.userId;
    if (method === "PUT") followingCreator.add(creatorId);
    else followingCreator.delete(creatorId);
    if (profile) {
      const key = profile.handle;
      const was = profileFollowState.get(key) ?? profile.following;
      const next = method === "PUT";
      profileFollowState.set(key, next);
      const def = CREATOR_BY_HANDLE.get(key);
      const delta = next && !was ? 1 : !next && was ? -1 : 0;
      PROFILES[key] = {
        ...PROFILES[key],
        following: next,
        followerCount: (def?.followerCount ?? profile.followerCount) + delta,
      };
      if (def && delta) def.followerCount += delta;
    }
    return { following: followingCreator.has(creatorId), subscriberCount: CREATOR_BY_HANDLE.get(profile.handle)?.followerCount ?? profile.followerCount } as T;
  }

  if (pathname === "/api/notifications" && method === "GET") {
    if (!mockSession) throw new Error("unauthorized");
    const unread = mockNotifications.filter((n) => !n.notification.readAt).length;
    return { items: mockNotifications.slice(0, 50).map(notificationWithContext), unread, hasMore: mockNotifications.length > 50 } as T;
  }
  if (pathname === "/api/notifications" && method === "POST") {
    if (!mockSession) throw new Error("unauthorized");
    const body = init?.body ? JSON.parse(String(init.body)) as { ids?: string[]; all?: boolean } : {};
    const selected = new Set(Array.isArray(body.ids) ? body.ids : []);
    mockNotifications = mockNotifications.map((item) => body.all || selected.has(item.notification.id) ? {
      ...item,
      notification: { ...item.notification, readAt: item.notification.readAt ?? new Date().toISOString() },
    } : item);
    return { ok: true } as T;
  }

  if (pathname === "/api/studio/games" && method === "GET") {
    if (!mockSession) throw new Error("unauthorized");
    if (studioEmptyPreviewEnabled()) return [] as T;
    return studioGames.map(studioListRow) as T;
  }

  if (pathname === "/api/studio/profile" && method === "GET") {
    if (!mockSession) throw new Error("unauthorized");
    return PROFILES["demo-player"] as T;
  }

  if (pathname === "/api/studio/profile" && method === "PATCH") {
    if (!mockSession) throw new Error("unauthorized");
    const body = init?.body ? JSON.parse(String(init.body)) as { displayName?: string; bio?: string } : {};
    const profile = PROFILES["demo-player"];
    if (typeof body.displayName === "string" && body.displayName.trim()) profile.displayName = body.displayName.trim().slice(0, 80);
    if (typeof body.bio === "string") profile.bio = body.bio.trim().slice(0, 500);
    for (const game of [...ALL_WORLDS, ...studioGames]) {
      if (game.creator.id === profile.userId) game.creator = { id: profile.userId, handle: profile.handle, displayName: profile.displayName, avatarUrl: profile.avatarUrl };
    }
    return { ...profile, games: profileByHandle(profile.handle)?.games ?? [] } as T;
  }

  if (pathname === "/api/studio/analytics" && method === "GET") {
    if (!mockSession) throw new Error("unauthorized");
    if (studioEmptyPreviewEnabled()) {
      return {
        plays: 0,
        likes: 0,
        comments: 0,
        games: 0,
        subscribers: PROFILES["demo-player"].followerCount,
      } as T;
    }
    const plays = studioGames.reduce((sum, g) => sum + (playCounts.get(g.id) ?? g.playCount), 0);
    const likes = studioGames.reduce((sum, g) => sum + (likeCounts.get(g.id) ?? g.likeCount), 0);
    const comments = studioGames.reduce((sum, g) => sum + g.commentCount, 0);
    return { plays, likes, comments, games: studioGames.length, subscribers: PROFILES["demo-player"].followerCount } as T;
  }

  const studioGameMatch = pathname.match(/^\/api\/studio\/games\/([^/]+)$/);
  if (studioGameMatch && method === "GET") {
    if (!mockSession) throw new Error("unauthorized");
    const game = studioGames.find((g) => g.id === studioGameMatch[1]);
    if (!game) throw new Error("not_found");
    return {
      ...studioListRow(game),
      ...mockWorkspaceMetrics(game),
    } as T;
  }
  if (studioGameMatch && method === "PATCH") {
    if (!mockSession) throw new Error("unauthorized");
    const game = studioGames.find((g) => g.id === studioGameMatch[1]);
    if (!game) throw new Error("not_found");
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    if (body.visibility && body.visibility !== "private" && !game.artifactUrl) throw new Error("game_not_ready");
    if (typeof body.title === "string") {
      game.title = body.title.trim().slice(0, 100);
      game.slug = slugify(game.title);
    }
    if (typeof body.description === "string") { game.description = body.description.trim().slice(0, 10000); game.summary = undefined; }
    if (typeof body.category === "string") game.category = body.category;
    if (Array.isArray(body.tags)) game.tags = body.tags.map(String);
    if (body.visibility === "private" || body.visibility === "unlisted" || body.visibility === "public") {
      game.visibility = body.visibility;
    }
    game.updatedAt = new Date().toISOString();
    return studioListRow(game) as T;
  }
  if (studioGameMatch && method === "DELETE") {
    if (!mockSession) throw new Error("unauthorized");
    if (JSON.parse(String(init?.body ?? "{}"))?.confirm !== true) throw new Error("confirmation_required");
    const index = studioGames.findIndex((g) => g.id === studioGameMatch[1]);
    if (index < 0) throw new Error("not_found");
    const [deleted] = studioGames.splice(index, 1);
    mockDrafts.delete(deleted!.id);
    void persistDrafts();
    return { deleted: true } as T;
  }

  const authzMatch = pathname.match(/^\/api\/studio\/authorizations\/([^/]+)$/);
  if (authzMatch && method === "GET") {
    if (!mockSession) throw new Error("unauthorized");
    return {
      id: "authz_demo",
      deviceName: "Codex Agent (mock)",
      scopes: ["games:read", "games:write", "games:publish"],
      expiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
    } as T;
  }
  const authzApprove = pathname.match(/^\/api\/studio\/authorizations\/([^/]+)\/approve$/);
  if (authzApprove && method === "POST") {
    if (!mockSession) throw new Error("unauthorized");
    return { approved: true } as T;
  }

  return undefined;
}
