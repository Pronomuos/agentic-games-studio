export function worldKind(category: string) {
  const labels: Record<string, string> = { places: "Place to explore", nature: "Garden & nature", objects: "Object or model", science: "Learn something", experiment: "Small experiment", arcade: "Game", puzzle: "Game", multiplayer: "Game" };
  return labels[category] ?? "Interactive world";
}
