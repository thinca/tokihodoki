export interface SavedTime {
  elapsedMs: number;
  /** Whether the puzzle was solved; the time is then the time it took. */
  finished: boolean;
}

/** Measures the time spent on a puzzle, only while it is running. */
export class PlayTimer {
  private elapsed: number;
  private since: number | null = null;
  private done: boolean;

  constructor(saved?: SavedTime) {
    this.elapsed = saved?.elapsedMs ?? 0;
    this.done = saved?.finished ?? false;
  }

  get finished(): boolean {
    return this.done;
  }

  get running(): boolean {
    return this.since !== null;
  }

  resume(now: number): void {
    if (!this.done && this.since === null) this.since = now;
  }

  pause(now: number): void {
    if (this.since === null) return;
    this.elapsed += now - this.since;
    this.since = null;
  }

  finish(now: number): void {
    this.pause(now);
    this.done = true;
  }

  /** Lets it run on from where it stopped, as another board has taken the place of the solved one. */
  reopen(): void {
    this.done = false;
  }

  /** Counts at least the time given as played. */
  catchUp(elapsedMs: number, now: number): void {
    this.elapsed += Math.max(0, elapsedMs - this.elapsedMs(now));
  }

  reset(): void {
    this.elapsed = 0;
    this.since = null;
    this.done = false;
  }

  elapsedMs(now: number): number {
    return this.elapsed + (this.since === null ? 0 : now - this.since);
  }

  save(now: number): SavedTime {
    return { elapsedMs: this.elapsedMs(now), finished: this.done };
  }
}

/** "m:ss", or "h:mm:ss" from an hour. */
export function formatDuration(ms: number): string {
  const total = Math.floor(ms / 1000);
  const s = total % 60;
  const m = Math.floor(total / 60) % 60;
  const h = Math.floor(total / 3600);
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}
