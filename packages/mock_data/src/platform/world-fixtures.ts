import type { Creator, Game } from "./types.js";

const art = {
  garden: new URL("../../assets/worlds/botanical-garden.jpg", import.meta.url).href,
  ship: new URL("../../assets/worlds/ship-study.jpg", import.meta.url).href,
  orbits: new URL("../../assets/worlds/pocket-orbits.svg", import.meta.url).href,
  night: new URL("../../assets/worlds/night-drive.jpg", import.meta.url).href,
  island: new URL("../../assets/worlds/tiny-island.svg", import.meta.url).href,
  rain: new URL("../../assets/worlds/rainy-window.jpg", import.meta.url).href,
  room: new URL("../../assets/worlds/orbit-room.jpg", import.meta.url).href,
};
export const MOCK_PROFILE_COVER = art.garden;
export const MOCK_WORLD_COLLECTIONS = [
  { id: "quiet", title: "A little peace and quiet", description: "Places I go when the day gets a little loud.", worldIds: ["world-botanical-garden", "world-night-drive", "world-rainy-window"] },
  { id: "curiosity", title: "Things I got curious about", description: "Small experiments, a few rabbit holes, and one very big ship.", worldIds: ["world-ship-study", "world-pocket-orbits"] },
  { id: "for-us", title: "Made for us", description: "A little place to share with my favorite people.", worldIds: ["world-tiny-island", "world-botanical-garden"] },
];

type WorldSpec = { id: string; title: string; description: string; summary: string; experienceType: string; art: keyof typeof art | null; visibility: Game["visibility"]; category: string; tags: string[]; ownerId?: string };
const specs: WorldSpec[] = [
  { id: "world-botanical-garden", title: "A garden that tells stories", summary: "A walk among trees, with a story at every leaf.", description: "I made a little botanical garden for slow evenings. Walk up to a tree to discover how its pollen travels, or just stay for the light.\n\nI wanted it to feel like someone showing you their favourite place. There is a tiny surprise behind the lemon tree.", experienceType: "Guided garden", art: "garden", visibility: "public", category: "nature", tags: ["nature", "learning", "audio", "garden"], ownerId: "creator_mira" },
  { id: "world-ship-study", title: "One very good ship", summary: "No quests. Just a ship I couldn't stop looking at.", description: "Three evenings building the ship from my childhood book.\nYou can step into the captain’s cabin — I left something there.", experienceType: "3D model", art: "ship", visibility: "public", category: "objects", tags: ["3d", "model", "ship", "history"] },
  { id: "world-orbit-room", title: "A room for tiny planets", summary: "The whole solar system, just above the coffee table.", description: "I wanted to hold the solar system in my living room. Drag a planet and watch the others follow.\n\nStill figuring out the scale, but I like how the whole room feels different when the sun lights up.", experienceType: "Interactive room", art: "room", visibility: "public", category: "science", tags: ["space", "planets", "room"], ownerId: "creator_luna" },
  { id: "world-evening-rain", title: "Rain, with nowhere to be", summary: "A window, a warm lamp, and an evening off.", description: "A small room, a big window, and a day of rain. I made this to have a quiet place to think, with nothing to do but be here.\n\nTry changing the warmth of the light. I keep coming back to the soft amber one.", experienceType: "Quiet space", art: "rain", visibility: "public", category: "atmosphere", tags: ["rain", "quiet", "room"], ownerId: "creator_neon" },
  { id: "world-pocket-island", title: "A pocket island", summary: "A tiny island to explore at your own pace.", description: "A tiny island to explore at your own pace. Climb the hill, find the little notes, and see what changes with the weather.\n\nMade it for a friend who needed a little sea air this week.", experienceType: "Little place", art: "island", visibility: "public", category: "places", tags: ["simple", "island", "friends"], ownerId: "creator_loop" },
  { id: "world-pocket-orbits", title: "Pocket orbits", summary: "A sun, a few spheres, and a little curiosity.", description: "My first little experiment with moving things in 3D. A few colored spheres orbit a tiny sun. Try changing the speed or picking a planet to follow. Built in an evening; shared because it made me smile.", experienceType: "Small experiment", art: "orbits", visibility: "public", category: "science", tags: ["space", "simple", "experiment", "planets"] },
  { id: "world-night-drive", title: "Nowhere in particular", summary: "A midnight ride with no destination.", description: "A quiet road, a little rain, and the city somewhere in the distance. Change the time of night, look out at the lights, or just stay for a while. Made this for the friends who miss our late-night drives.", experienceType: "Atmosphere", art: "night", visibility: "unlisted", category: "atmosphere", tags: ["night", "rain", "drive", "relaxing"] },
  { id: "world-tiny-island", title: "Our little island", summary: "A tiny place for our favorite people.", description: "One little house, three trees, and a whole lot of sea. A simple low-poly island I made as a tiny escape for our group chat. Turn it around, find your favorite spot, and send the link to someone you'd bring along.", experienceType: "Little place", art: "island", visibility: "unlisted", category: "places", tags: ["simple", "low-poly", "island", "friends"] },
  { id: "world-rainy-window", title: "Rain on a quiet afternoon", summary: "Rain, a warm lamp, and a little room to think.", description: "A small room for the days when I need to tune everything out. Watch the rain find its way down the window and change the warmth of the light. Still tinkering with this one; keeping it just for me for now.", experienceType: "Quiet space", art: "rain", visibility: "private", category: "atmosphere", tags: ["rain", "quiet", "room"] },
  { id: "world-garden-sketch", title: "A little garden", summary: "Three trees, a bench, and somewhere to pause.", description: "A small garden I'm making after work. There are three trees, a bench, and enough quiet for a friend to come along. Still finding its shape; happy to share it along the way.", experienceType: "Place to explore", art: null, visibility: "public", category: "nature", tags: ["garden", "simple", "place"] },
  { id: "world-object-sketch", title: "Something taking shape", summary: "An object I'm still figuring out.", description: "One little object to turn around and look at. I'm curious about how the light catches its edges. No goal, just a shape I wanted to show a friend.", experienceType: "Object or model", art: null, visibility: "public", category: "objects", tags: ["object", "simple", "model"], ownerId: "creator_neon" },
  { id: "world-orbit-sketch", title: "An idea in motion", summary: "A tiny experiment with things that move.", description: "A few circles following each other around. Change the speed, pick a color, and see what happens. One of those little evening experiments that grew on me.", experienceType: "Small experiment", art: null, visibility: "public", category: "science", tags: ["motion", "simple", "experiment"], ownerId: "creator_luna" },
];

export function createMockWorlds(creator: (id: string) => Creator): Game[] {
  return specs.map((spec, index) => ({
    id: spec.id, title: spec.title, slug: spec.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""),
    description: spec.description, summary: spec.summary, experienceType: spec.experienceType, thumbnailUrl: spec.art ? art[spec.art] : null,
    visibility: spec.visibility, category: spec.category, tags: spec.tags, engine: "threejs",
    playCount: 0, likeCount: ({ "world-botanical-garden": 84, "world-ship-study": 286, "world-orbit-room": 412 } as Record<string, number>)[spec.id] ?? 0, commentCount: spec.visibility === "private" ? 0 : spec.id === "world-botanical-garden" ? 6 : 4,
    publishedAt: new Date(Date.now() - index * 86_400_000).toISOString(), updatedAt: new Date(Date.now() - index * 86_400_000).toISOString(),
    creator: creator(spec.ownerId ?? "creator_demo"),
  }));
}
