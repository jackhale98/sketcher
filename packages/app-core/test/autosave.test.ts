import { describe, expect, it, vi } from 'vitest';
import { AutosaveScheduler } from '../src/autosave.ts';

describe('AutosaveScheduler', () => {
  it('debounces and saves the newest value once', async () => {
    vi.useFakeTimers();
    const saved: number[] = [];
    const a = new AutosaveScheduler<number>(
      async (v) => void saved.push(v),
      () => {},
      1000,
      globalThis,
    );
    a.schedule(1);
    a.schedule(2);
    vi.advanceTimersByTime(999);
    expect(saved).toEqual([]);
    vi.advanceTimersByTime(1);
    await vi.runAllTimersAsync();
    expect(saved).toEqual([2]);
    expect(a.status).toBe('saved');
    vi.useRealTimers();
  });

  it('flush saves immediately and never overlaps saves', async () => {
    let active = 0;
    let maxActive = 0;
    const saved: number[] = [];
    const a = new AutosaveScheduler<number>(async (v) => {
      active++;
      maxActive = Math.max(maxActive, active);
      await new Promise((r) => setTimeout(r, 5));
      saved.push(v);
      active--;
    });
    a.schedule(1);
    const f1 = a.flush();
    a.schedule(2);
    const f2 = a.flush();
    await Promise.all([f1, f2]);
    expect(saved).toEqual([1, 2]);
    expect(maxActive).toBe(1);
    expect(a.hasUnsaved).toBe(false);
  });

  it('keeps the value after a failed save and retries on the next flush', async () => {
    let fail = true;
    const saved: number[] = [];
    const statuses: string[] = [];
    const a = new AutosaveScheduler<number>(
      async (v) => {
        if (fail) throw new Error('quota');
        saved.push(v);
      },
      (s) => statuses.push(s),
    );
    a.schedule(7);
    await a.flush();
    expect(a.status).toBe('error');
    expect((a.lastError as Error).message).toBe('quota');
    fail = false;
    await a.flush();
    expect(saved).toEqual([7]);
    expect(statuses).toContain('error');
    expect(a.status).toBe('saved');
  });

  /** A scheduler on fake time whose saves succeed or fail as told. */
  function rig() {
    vi.useFakeTimers();
    const state = { fail: false, at: [] as number[], saved: [] as string[] };
    const t0 = Date.now();
    const a = new AutosaveScheduler<string>(async (v) => {
      state.at.push(Date.now() - t0);
      if (state.fail) throw new Error('quota');
      state.saved.push(v);
    });
    return { a, state };
  }

  it('saves during continuous editing, within 5 s of the first unsaved change', async () => {
    const { a, state } = rig();
    try {
      for (let i = 1; i <= 40; i++) {
        a.schedule(`v${i}`);
        await vi.advanceTimersByTimeAsync(500);
      }
      // 20 s of edits half a second apart: the 1 s pause alone would never come.
      expect(state.at.length).toBeGreaterThanOrEqual(3);
      expect(state.at[0]).toBeLessThanOrEqual(5000);
      for (let i = 1; i < state.at.length; i++)
        expect(state.at[i]! - state.at[i - 1]!).toBeLessThanOrEqual(5500);
      await vi.runAllTimersAsync();
      expect(state.saved.at(-1)).toBe('v40');
    } finally {
      vi.useRealTimers();
    }
  });

  it('retries a failed save by itself, waiting longer each time, until it works', async () => {
    const { a, state } = rig();
    try {
      state.fail = true;
      a.schedule('x');
      await vi.advanceTimersByTimeAsync(15_500);
      expect(state.at).toEqual([1000, 3000, 7000, 15_000]);
      expect(a.status).toBe('error');
      expect(a.hasUnsaved).toBe(true);
      state.fail = false;
      await vi.advanceTimersByTimeAsync(16_000);
      expect(state.saved).toEqual(['x']);
      expect(a.status).toBe('saved');
      expect(a.lastError).toBeNull();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('flush says whether everything is written', async () => {
    const { a, state } = rig();
    try {
      expect(await a.flush()).toBe(true);
      a.schedule('A');
      state.fail = true;
      expect(await a.flush()).toBe(false);
      expect(await a.flush()).toBe(false);
      state.fail = false;
      expect(await a.flush()).toBe(true);
      expect(state.saved).toEqual(['A']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('two flushes at once both wait for the result and agree', async () => {
    const { a, state } = rig();
    try {
      state.fail = true;
      a.schedule('A');
      expect(await Promise.all([a.flush(), a.flush()])).toEqual([false, false]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('discard forgets the pending value and its retry', async () => {
    const { a, state } = rig();
    try {
      state.fail = true;
      a.schedule('A');
      await a.flush();
      a.discard();
      expect(a.status).toBe('saved');
      expect(a.hasUnsaved).toBe(false);
      expect(a.lastError).toBeNull();
      state.fail = false;
      await vi.advanceTimersByTimeAsync(120_000);
      expect(state.saved).toEqual([]);
      a.schedule('B');
      await vi.advanceTimersByTimeAsync(1000);
      expect(state.saved).toEqual(['B']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a save under way when its value is discarded does not bring it back by failing', async () => {
    let fail: (e: Error) => void = () => {};
    const saved: string[] = [];
    const a = new AutosaveScheduler<string>((v) => {
      if (v === 'A') return new Promise<void>((_, reject) => (fail = reject));
      saved.push(v);
      return Promise.resolve();
    });
    a.schedule('A');
    const f = a.flush();
    a.discard();
    a.schedule('B');
    fail(new Error('late'));
    expect(await f).toBe(true);
    expect(saved).toEqual(['B']);
    expect(a.status).toBe('saved');
  });
});
