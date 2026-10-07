export function isMockDataEnabled(): boolean {
  return import.meta.env.VITE_USE_MOCK_DATA === "true";
}
