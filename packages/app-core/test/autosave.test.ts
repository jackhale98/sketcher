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
});
