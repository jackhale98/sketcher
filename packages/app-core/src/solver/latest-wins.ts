/**
 * Latest-wins scheduling (plan §7.4): per channel, at most one request is in flight and at
 * most one is queued. A newer request replaces the queued one, whose promise rejects with
 * SupersededError. The in-flight request always completes (the worker cannot be interrupted
 * mid-solve), so results arrive in request order and are never stale relative to each other.
 */

export class SupersededError extends Error {
  constructor(channel: string) {
    super(`request on channel '${channel}' was superseded by a newer request`);
    this.name = 'SupersededError';
  }
}

export function isSuperseded(e: unknown): e is SupersededError {
  return e instanceof SupersededError;
}

interface Pending<T> {
  run: () => Promise<T>;
  resolve: (v: T) => void;
  reject: (e: unknown) => void;
}

interface ChannelState {
  inFlight: boolean;
  queued: Pending<unknown> | null;
}

export class LatestWins {
  private readonly channels = new Map<string, ChannelState>();

  /** Schedule `run` on `channel`. Resolves with its result, or rejects if superseded. */
  schedule<T>(channel: string, run: () => Promise<T>): Promise<T> {
    let state = this.channels.get(channel);
    if (!state) {
      state = { inFlight: false, queued: null };
      this.channels.set(channel, state);
    }
    return new Promise<T>((resolve, reject) => {
      const p: Pending<T> = { run, resolve, reject };
      if (!state.inFlight) {
        this.start(channel, state, p as Pending<unknown>);
      } else {
        state.queued?.reject(new SupersededError(channel));
        state.queued = p as Pending<unknown>;
      }
    });
  }

  /** Number of channels with work in flight (for tests and diagnostics). */
  get busyChannels(): number {
    let n = 0;
    for (const s of this.channels.values()) if (s.inFlight) n++;
    return n;
  }

  private start(channel: string, state: ChannelState, p: Pending<unknown>): void {
    state.inFlight = true;
    let promise: Promise<unknown>;
    try {
      promise = p.run();
    } catch (e) {
      promise = Promise.reject(e);
    }
    promise.then(p.resolve, p.reject).finally(() => {
      state.inFlight = false;
      const next = state.queued;
      state.queued = null;
      if (next) this.start(channel, state, next);
      else this.channels.delete(channel);
    });
  }
}
