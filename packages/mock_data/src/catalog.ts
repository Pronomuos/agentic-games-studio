import type { CatalogGameDto } from "@flumen/shared/browser";

export const MOCK_CATALOG_GAMES: readonly CatalogGameDto[] = [
  {
    id: "mock-sky-rail-rumble",
    title: "Sky Rail Rumble",
    category: "arcade",
    thumbnailUrl: new URL("../assets/sky-rail-rumble.png", import.meta.url).href,
    engine: "threejs",
  },
  {
    id: "mock-moss-maze",
    title: "Moss Maze",
    category: "puzzle",
    thumbnailUrl: new URL("../assets/moss-maze.png", import.meta.url).href,
    engine: "threejs",
  },
  {
    id: "mock-buddy-brawl",
    title: "Buddy Brawl",
    category: "multiplayer",
    thumbnailUrl: new URL("../assets/buddy-brawl.png", import.meta.url).href,
    engine: "threejs",
  },
  {
    id: "mock-moon-miner",
    title: "Moon Miner",
    category: "arcade",
    thumbnailUrl: new URL("../assets/moon-miner.png", import.meta.url).href,
    engine: "threejs",
  },
  {
    id: "mock-tiny-tactics",
    title: "Tiny Tactics",
    category: "puzzle",
    thumbnailUrl: new URL("../assets/tiny-tactics.png", import.meta.url).href,
    engine: "threejs",
  },
  {
    id: "mock-ghost-garden",
    title: "Ghost Garden",
    category: "other",
    thumbnailUrl: new URL("../assets/ghost-garden.png", import.meta.url).href,
    engine: "threejs",
  },
] as const;

export function createMockCatalog(): CatalogGameDto[] {
  return MOCK_CATALOG_GAMES.map((game) => ({ ...game }));
}
