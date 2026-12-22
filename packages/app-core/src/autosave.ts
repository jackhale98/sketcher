/**
 * Debounced autosave (ADR-009), DOM-free: the UI supplies the save function and calls flush()
 * on visibilitychange/pagehide. Saves never overlap; the newest document always wins. Editing
 * without a pause still saves every few seconds, and a failed save is tried again by itself.
 */

export type SaveStatus = 'saved' | 'pending' | 'saving' | 'error';

export interface Timers {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface AutosaveLimits {
  /** Longest a change waits while others keep coming (ms). */
  maxWaitMs?: number;
  /** First and longest pause before a failed save is tried again (ms); it doubles in between. */
  retryMs?: number;
  maxRetryMs?: number;
}

export class AutosaveScheduler<T> {
  status: SaveStatus = 'saved';
  lastError: unknown = null;
  lastSavedAt: number | null = null;
  private pending: T | null = null;
  /** When the oldest change not yet given to a save was made. */
  private waitingSince: number | null = null;
  private failures = 0;
  /** Raised by discard(): a save still running then has nothing to say about what came later. */
  private epoch = 0;
  private timer: unknown = null;
  private running: Promise<void> | null = null;
  private readonly maxWaitMs: number;
  private readonly retryMs: number;
  private readonly maxRetryMs: number;

  constructor(
    private readonly save: (value: T) => Promise<void>,
    private readonly onStatus: (s: SaveStatus) => void = () => {},
    private readonly delayMs = 1000,
    private readonly timers: Timers = globalThis as unknown as Timers,
    private readonly now: () => number = () => Date.now(),
    limits: AutosaveLimits = {},
  ) {
    this.maxWaitMs = Math.max(delayMs, limits.maxWaitMs ?? 5000);
    this.retryMs = limits.retryMs ?? 2000;
    this.maxRetryMs = limits.maxRetryMs ?? 60_000;
  }

  /** Note a new value to save after the debounce delay, or sooner if changes have waited long. */
  schedule(value: T): void {
    this.pending = value;
    this.waitingSince ??= this.now();
    this.set('pending');
    const left = this.waitingSince + this.maxWaitMs - this.now();
    // A clock set back must not hold the save up.
    this.arm(Math.max(0, Math.min(this.delayMs, left)));
  }

  /**
   * Save now if anything is pending; resolves when everything scheduled so far is written (true)
   * or when a save failed (false: the value is kept and tried again by itself; see `lastError`).
   */
  async flush(): Promise<boolean> {
    this.disarm();
    while (this.running) await this.running;
    if (this.pending === null) return true;
    const value = this.pending;
    const epoch = this.epoch;
    this.pending = null;
    this.waitingSince = null;
    this.set('saving');
    this.running = this.save(value).then(
      () => {
        if (epoch !== this.epoch) return;
        this.lastSavedAt = this.now();
        this.lastError = null;
        this.failures = 0;
        this.set(this.pending === null ? 'saved' : 'pending');
      },
      (e: unknown) => {
        if (epoch !== this.epoch) return;
        this.lastError = e;
        // Keep the unsaved value so the next flush retries it (unless something newer arrived).
        if (this.pending === null) this.pending = value;
        this.waitingSince = this.now();
        this.arm(Math.min(this.maxRetryMs, this.retryMs * 2 ** Math.min(this.failures, 20)));
        this.failures++;
        this.set('error');
      },
    );
    try {
      await this.running;
    } finally {
      this.running = null;
    }
    if (this.pending === null) return true;
    return this.status === 'error' ? false : this.flush();
  }

  /**
   * Forget what is not yet written (its sketch was deleted): nothing pending, no retry. A save
   * already under way cannot be called back; await flush() first where that matters.
   */
  discard(): void {
    this.disarm();
    this.epoch++;
    this.pending = null;
    this.waitingSince = null;
    this.failures = 0;
    this.lastError = null;
    this.set('saved');
  }

  get hasUnsaved(): boolean {
    return this.pending !== null || this.running !== null;
  }

  private arm(ms: number): void {
    this.disarm();
    this.timer = this.timers.setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, ms);
  }

  private disarm(): void {
    if (this.timer !== null) this.timers.clearTimeout(this.timer);
    this.timer = null;
  }

  private set(s: SaveStatus): void {
    this.status = s;
    this.onStatus(s);
  }
}
