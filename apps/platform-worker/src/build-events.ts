import type { games } from "@flumen/platform-db";
export type BuildProgress = NonNullable<typeof games.$inferSelect.publishProgress>;
export type BuildObserver = (event: { progress: BuildProgress; buildLog: string }) => Promise<void>;

export class BuildReporter {
  readonly progress: BuildProgress = { phase: "source_prepare", phaseStartedAt: new Date().toISOString(), updatedAt: new Date().toISOString(), timingsMs: {} };
  private lastFlush = 0;
  private pending = Promise.resolve();
  constructor(private log: string[], private observer?: BuildObserver) {}
  append(text: string) { this.log.splice(0, this.log.length, (this.log.join("") + text).slice(-32_768)); }
  async flush() { this.lastFlush = Date.now(); this.progress.updatedAt = new Date().toISOString(); const event = { progress: structuredClone(this.progress), buildLog: this.log.join("") }; this.pending = this.pending.then(async () => { await this.observer?.(event); }); await this.pending; }
  async output(text: string) { this.append(text); if (Date.now() - this.lastFlush >= 1000) await this.flush(); }
  async measure<T>(phase: string, action: () => Promise<T>): Promise<T> {
    const start = Date.now(); this.progress.phase = phase; this.progress.phaseStartedAt = new Date(start).toISOString();
    this.append(`\n[build-phase] ${phase} started\n`); await this.flush();
    try { return await action(); }
    catch (error) { this.progress.errorPhase = phase; throw error; }
    finally { this.progress.timingsMs[phase] = Date.now() - start; this.append(`\n[build-phase] ${phase} ${Date.now() - start} ms\n`); await this.flush(); }
  }
}
