export type CreatorDef = {
  id: string;
  handle: string;
  displayName: string;
  bio: string;
  followerCount: number;
  /** Whether the mock viewer (demo-player) follows this creator. */
  followedByViewer: boolean;
};

export const MOCK_CREATOR_DEFS: CreatorDef[] = [
  {
    id: "creator_demo",
    handle: "demo-player",
    displayName: "Maksim Demo",
    bio: "Browser-first games built with agents. Publishing via Flumen Creator Tools.",
    followerCount: 1284,
    followedByViewer: false,
  },
  {
    id: "creator_mira",
    handle: "pixel-mira",
    displayName: "Pixel Mira",
    bio: "Pixel art, couch co-op, and short sessions on one screen.",
    followerCount: 402,
    followedByViewer: true,
  },
  {
    id: "creator_neon",
    handle: "neon-fox",
    displayName: "Neon Fox",
    bio: "Neon, speed, and arcade sessions — no grind.",
    followerCount: 2190,
    followedByViewer: true,
  },
  {
    id: "creator_luna",
    handle: "quiet-luna",
    displayName: "Quiet Luna",
    bio: "Meditative worlds and atmosphere experiments.",
    followerCount: 876,
    followedByViewer: false,
  },
  {
    id: "creator_stack",
    handle: "stack-rider",
    displayName: "Stack Rider",
    bio: "Hardcore reflex games and weekly leaderboards.",
    followerCount: 531,
    followedByViewer: false,
  },
  {
    id: "creator_loop",
    handle: "loop-wizard",
    displayName: "Loop Wizard",
    bio: "Puzzles about cycles, patterns, and one more level.",
    followerCount: 967,
    followedByViewer: true,
  },
];

export const MOCK_CREATOR_HANDLES = MOCK_CREATOR_DEFS.map((c) => c.handle);

export const MOCK_DEMO_USER_ID = "creator_demo";

export const MOCK_GAME_DESCRIPTIONS: Record<string, string> = {
  "mock-sky-rail-rumble": "Rail arcade racer: dodge obstacles, collect stars, and stay on the track.",
  "mock-moss-maze": "Cozy maze with logic gates and secrets hidden in the moss.",
  "mock-buddy-brawl": "Fast same-screen duels — perfect with friends.",
  "mock-moon-miner": "Mine the moon and upgrade your drill before oxygen runs out.",
  "mock-tiny-tactics": "Micro-strategy: three units, one map, lots of combos.",
  "mock-ghost-garden": "Calm ghost garden: place fireflies and wake the flowers.",
  "mock-neon-drift": "Drift through neon rings — chain combos without touching the walls.",
  "mock-orbit-dash": "Orbital runner: leap gaps under shifting gravity.",
  "mock-crystal-link": "Link matching crystals before the board overflows.",
  "mock-dream-draft": "Atmospheric platformer draft — coming soon in Studio.",
};

/** Catalog game → owner */
export const MOCK_CATALOG_OWNER: Record<string, string> = {
  "mock-sky-rail-rumble": "creator_demo",
  "mock-moss-maze": "creator_demo",
  "mock-buddy-brawl": "creator_mira",
  "mock-moon-miner": "creator_mira",
  "mock-tiny-tactics": "creator_neon",
  "mock-ghost-garden": "creator_luna",
};

export type SyntheticGameDef = {
  id: string;
  title: string;
  category: string;
  ownerId: string;
  thumbIndex: number;
  engine?: string;
};

export const MOCK_SYNTHETIC_GAMES: SyntheticGameDef[] = [
  { id: "mock-neon-drift", title: "Neon Drift", category: "arcade", ownerId: "creator_neon", thumbIndex: 0 },
  { id: "mock-orbit-dash", title: "Orbit Dash", category: "arcade", ownerId: "creator_stack", thumbIndex: 3 },
  { id: "mock-crystal-link", title: "Crystal Link", category: "puzzle", ownerId: "creator_loop", thumbIndex: 1 },
];

export const MOCK_DEMO_SESSION_USER = {
  id: MOCK_DEMO_USER_ID,
  name: "Maksim Demo",
  email: "demo@flumen.local",
  image: null as string | null,
  emailVerified: true,
};

/** Real titles/copy when a local build is wired (feed still uses mock ids for API). */
export const MOCK_LOCAL_DISPLAY: Record<string, { title: string; description?: string }> = {
  "mock-sky-rail-rumble": { title: "Echo Station", description: "Co-op orbital station — local build." },
  "mock-moss-maze": { title: "Three.js Site", description: "Local arcade build." },
  "mock-buddy-brawl": { title: "Capybara Turbo Slide", description: "3D slide — local build." },
  "mock-moon-miner": { title: "VOLT", description: "Electric mosquito platformer — local build." },
  "mock-tiny-tactics": { title: "Three.js Template", description: "Starter template dist." },
  "mock-neon-drift": { title: "VOLT (Neon slot)", description: "Same local build as Moon Miner card." },
  "mock-orbit-dash": { title: "Echo Station (alt)", description: "Local echo-station build." },
  "mock-crystal-link": { title: "Three.js Site (alt)", description: "Local three-js-8 build." },
  "mock-ghost-garden": { title: "Под листом", description: "Cozy 3D life under the floorboards — local build." },
  "mock-dream-draft": { title: "Three.js Template (draft)", description: "Local template dist." },
};

/** Dev-only: Vite serves `/local-play/<slug>/` from `local-games.manifest.json` at repo root. */
export const MOCK_LOCAL_PLAY_URLS: Record<string, string> = {
  "mock-sky-rail-rumble": "/local-play/echo-station/index.html",
  "mock-moss-maze": "/local-play/three-js-8/index.html",
  "mock-buddy-brawl": "/local-play/capybara-slide/index.html",
  "mock-moon-miner": "/local-play/volt-mosquito/index.html",
  "mock-tiny-tactics": "/local-play/threejs-template/index.html",
  "mock-neon-drift": "/local-play/volt-mosquito/index.html",
  "mock-orbit-dash": "/local-play/echo-station/index.html",
  "mock-crystal-link": "/local-play/three-js-8/index.html",
  "mock-ghost-garden": "/local-play/pod-listom/index.html",
  "mock-dream-draft": "/local-play/threejs-template/index.html",
};
