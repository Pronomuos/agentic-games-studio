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
