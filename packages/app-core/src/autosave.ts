/**
 * Debounced autosave (ADR-009), DOM-free: the UI supplies the save function and calls flush()
 * on visibilitychange/pagehide. Saves never overlap; the newest document always wins.
 */

export type SaveStatus = 'saved' | 'pending' | 'saving' | 'error';

export interface Timers {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export class AutosaveScheduler<T> {
  status: SaveStatus = 'saved';
  lastError: unknown = null;
  lastSavedAt: number | null = null;
  private pending: T | null = null;
  private timer: unknown = null;
  private running: Promise<void> | null = null;

  constructor(
    private readonly save: (value: T) => Promise<void>,
    private readonly onStatus: (s: SaveStatus) => void = () => {},
    private readonly delayMs = 1000,
    private readonly timers: Timers = globalThis as unknown as Timers,
    private readonly now: () => number = () => Date.now(),
  ) {}

  /** Note a new value to save after the debounce delay. */
  schedule(value: T): void {
    this.pending = value;
    this.set('pending');
    if (this.timer !== null) this.timers.clearTimeout(this.timer);
    this.timer = this.timers.setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, this.delayMs);
  }

  /** Save now if anything is pending; resolves when everything scheduled so far is written. */
  async flush(): Promise<void> {
    if (this.timer !== null) {
      this.timers.clearTimeout(this.timer);
      this.timer = null;
    }
    while (this.running) await this.running;
    if (this.pending === null) return;
    const value = this.pending;
    this.pending = null;
    this.set('saving');
    this.running = this.save(value).then(
      () => {
        this.lastSavedAt = this.now();
        this.lastError = null;
        this.set(this.pending === null ? 'saved' : 'pending');
      },
      (e: unknown) => {
        this.lastError = e;
        // Keep the unsaved value so the next flush retries it (unless something newer arrived).
        if (this.pending === null) this.pending = value;
        this.set('error');
      },
    );
    try {
      await this.running;
    } finally {
      this.running = null;
    }
    if (this.pending !== null && this.status !== 'error') await this.flush();
  }

  get hasUnsaved(): boolean {
    return this.pending !== null || this.running !== null;
  }

  private set(s: SaveStatus): void {
    this.status = s;
    this.onStatus(s);
  }
}
