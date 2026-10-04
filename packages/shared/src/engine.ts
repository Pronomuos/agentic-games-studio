export const GAME_ENGINES = ["threejs", "unity_web", "godot_web", "html5"] as const;
export type GameEngine = (typeof GAME_ENGINES)[number];

export function isGameEngine(value: string): value is GameEngine {
  return (GAME_ENGINES as readonly string[]).includes(value);
}

/** All new games use Three.js; prompt is kept for future routing if needed. */
export function inferEngineFromPrompt(_prompt: string): GameEngine {
  return "threejs";
}
