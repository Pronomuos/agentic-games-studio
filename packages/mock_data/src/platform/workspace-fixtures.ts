/** Preview analytics only. Production has daily opens but no audience/time telemetry yet. */
export function mockWorkspaceMetrics(game: { id: string; publishedAt: string | null; visibility: string }) {
  const pattern = [3, 6, 4, 6, 8, 5, 7, 5, 8, 10, 5, 6, 10, 12, 8, 6, 7, 9, 4, 8, 12, 14, 12, 9, 16, 14, 20, 25, 18, 16];
  const seed = [...game.id].reduce((total, char) => total + char.charCodeAt(0), 0) % 3;
  const live = Boolean(game.publishedAt) && game.visibility !== "private";
  const today = new Date();
  const end = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  const metrics = pattern.map((plays, i) => ({ day: new Date(end - (29 - i) * 86_400_000).toISOString().slice(0, 10), plays: live ? Math.max(1, plays - seed) : 0, likes: 0, comments: 0 }));
  // Visitor identifiers are local synthetic fixtures, never user tracking identifiers.
  let index = 0;
  const visits = metrics.flatMap((row) => Array.from({ length: row.plays }, () => {
    const number = index++;
    return { day: row.day, person: number < 86 ? number : number % 21, seconds: 210 + number % 25 };
  }));
  const periods = Object.fromEntries([7, 30].map((days) => {
    const subset = visits.filter((visit) => visit.day >= metrics[30 - days].day);
    const people = new Map<number, Set<string>>();
    for (const visit of subset) { const dates = people.get(visit.person) ?? new Set<string>(); dates.add(visit.day); people.set(visit.person, dates); }
    const returned = [...people.values()].filter((dates) => dates.size > 1).length;
    return [days, { visits: subset.length, people: people.size, activeSeconds: subset.length ? Math.round(subset.reduce((total, visit) => total + visit.seconds, 0) / subset.length) : 0, returnedPercent: people.size ? Math.round(returned / people.size * 100) : 0 }];
  }));
  return { metrics, audience: { preview: true as const, periods } };
}
