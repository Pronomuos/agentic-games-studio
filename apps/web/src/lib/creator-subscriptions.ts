export type CreatorSubscription = { following: boolean; subscriberCount: number; ready: boolean; busy: boolean };
type Request = <T>(path: string, init?: RequestInit) => Promise<T>;
type SubscriptionResponse = { following: boolean; subscriberCount: number };

/** One subscription per viewer/creator, shared by every world and profile. */
export function createCreatorSubscriptions(request: Request) {
  const values = new Map<string, CreatorSubscription>();
  const reads = new Map<string, Promise<void>>();
  const writes = new Map<string, Promise<void>>();
  const versions = new Map<string, number>();
  const listeners = new Set<() => void>();
  const key = (viewer: string, creator: string) => JSON.stringify([viewer, creator]);
  const emit = () => { for (const listener of listeners) listener(); };
  function read(viewer: string, creator: string) {
    const id = key(viewer, creator);
    if (!values.has(id)) values.set(id, { following: false, subscriberCount: 0, ready: false, busy: false });
    return values.get(id)!;
  }
  function update(viewer: string, creator: string, patch: Partial<CreatorSubscription>) {
    values.set(key(viewer, creator), { ...read(viewer, creator), ...patch }); emit();
  }
  function load(viewer: string, creator: string): Promise<void> {
    const id = key(viewer, creator);
    if (read(viewer, creator).ready) return Promise.resolve();
    if (reads.has(id)) return reads.get(id)!;
    const pending = request<SubscriptionResponse>(`/api/creators/${encodeURIComponent(creator)}/subscription`)
      .then(value => { update(viewer, creator, { ...value, ready: true }); })
      .finally(() => { reads.delete(id); });
    reads.set(id, pending); return pending;
  }
  function toggle(viewer: string, creator: string) {
    const id = key(viewer, creator);
    if (writes.has(id)) return writes.get(id)!;
    update(viewer, creator, { busy: true });
    const pending = (async () => {
      try {
        await load(viewer, creator);
        const value = await request<SubscriptionResponse>(`/api/creators/${encodeURIComponent(creator)}/follow`, {
          method: read(viewer, creator).following ? "DELETE" : "PUT", body: "{}",
        });
        versions.set(viewer, (versions.get(viewer) ?? 0) + 1);
        update(viewer, creator, { ...value, ready: true });
      } finally { writes.delete(id); update(viewer, creator, { busy: false }); }
    })();
    writes.set(id, pending); return pending;
  }
  return { read, load, toggle, version: (viewer: string) => versions.get(viewer) ?? 0,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; } };
}
