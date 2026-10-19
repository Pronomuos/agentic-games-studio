export type CreatorDef = {
  id: string;
  handle: string;
  displayName: string;
  avatarUrl?: string;
  bio: string;
  followerCount: number;
  /** Whether the mock viewer (demo-player) follows this creator. */
  followedByViewer: boolean;
};

export const MOCK_CREATOR_DEFS: CreatorDef[] = [
  {
    id: "creator_demo",
    handle: "demo-player",
    displayName: "Max",
    avatarUrl: new URL("../../assets/worlds/max-avatar.jpg", import.meta.url).href,
    bio: "Little worlds I make for myself and my friends. A few experiments, a few quiet places, and a ship I got a little carried away with.",
    followerCount: 1284,
    followedByViewer: false,
  },
  {
    id: "creator_mira",
    handle: "pixel-mira",
    displayName: "Mira",
    avatarUrl: new URL("../../assets/worlds/mira-avatar.svg", import.meta.url).href,
    bio: "Little gardens and things I make after work. Sometimes a game, sometimes just a place to hang out.",
    followerCount: 402,
    followedByViewer: true,
  },
  {
    id: "creator_neon",
    handle: "neon-fox",
    displayName: "Leo",
    avatarUrl: new URL("../../assets/worlds/leo-avatar.svg", import.meta.url).href,
    bio: "Neon, speed, and arcade sessions — no grind.",
    followerCount: 2190,
    followedByViewer: true,
  },
  {
    id: "creator_luna",
    handle: "quiet-luna",
    displayName: "Luna",
    avatarUrl: new URL("../../assets/worlds/luna-avatar.svg", import.meta.url).href,
    bio: "Quiet gardens, plants, and light. Making places I'd like to spend an afternoon in.",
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
    avatarUrl: new URL("../../assets/worlds/tiny-island.svg", import.meta.url).href,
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
  name: "Max",
  email: "demo@flumen.local",
  image: MOCK_CREATOR_DEFS[0].avatarUrl ?? null,
  emailVerified: true,
};

/** Real titles/copy when a local build is wired (feed still uses mock ids for API). */
export const MOCK_LOCAL_DISPLAY: Record<string, { title: string; description?: string }> = {
  "mock-sky-rail-rumble": { title: "Echo Station", description: "A small orbital station to explore together. Bring a friend and see what you can keep running." },
  "mock-moss-maze": { title: "A world in progress", description: "A little browser experiment I wanted to share while it takes shape." },
  "mock-buddy-brawl": { title: "Capybara Turbo Slide", description: "A tiny downhill adventure that got a little out of hand." },
  "mock-moon-miner": { title: "VOLT", description: "A small platformer about a very determined electric mosquito." },
  "mock-tiny-tactics": { title: "First little shapes", description: "An evening spent moving a few shapes around. My starting point for something new." },
  "mock-neon-drift": { title: "VOLT — one more try", description: "A few jumps, a little electricity, and a good reason to try again." },
  "mock-orbit-dash": { title: "An evening at Echo Station", description: "A little station for our next evening together." },
  "mock-crystal-link": { title: "Another little experiment", description: "Still finding its shape. Shared because a friend asked to see it." },
  "mock-ghost-garden": { title: "Под листом", description: "A cozy little life under the floorboards, with hidden places to discover." },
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
