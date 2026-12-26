import { describe, expect, it } from 'vitest';
import {
  inkOutline,
  NO_PRESSURE,
  sampleCount,
  StrokeBuilder,
  strokeChord,
  strokeHasPressure,
} from '../src/strokes.ts';

describe('StrokeBuilder', () => {
  it('stores x, y, relative time and clamped pressure', () => {
    const b = new StrokeBuilder(true);
    b.add(0, 0, 1000, 0.3);
    b.add(0.01, 0.002, 1016, 1.4);
    expect(b.samples).toEqual([0, 0, 0, 0.3, 0.01, 0.002, 16, 1]);
  });

  it('records −1 pressure when the device has none', () => {
    const b = new StrokeBuilder(false);
    b.add(1, 2, 5, 0.5);
    expect(b.samples[3]).toBe(NO_PRESSURE);
    expect(strokeHasPressure(b.samples)).toBe(false);
  });

  it('finds pressure that starts late (Apple Pencil): the values reported so far are kept', () => {
    const b = new StrokeBuilder(true);
    b.add(0, 0, 0, 0);
    b.add(1, 0, 4, 0.5);
    expect(strokeHasPressure(b.samples)).toBe(false); // nothing a pen without a sensor would not say
    b.add(2, 0, 8, 0.12);
    b.add(3, 0, 12, 0.5);
    expect([3, 7, 11, 15].map((i) => b.samples[i])).toEqual([0, 0.5, 0.12, 0.5]);
  });

  it('a pen without a sensor has no pressure, also when it lifts at 0', () => {
    const b = new StrokeBuilder(true);
    for (const [x, p] of [
      [0, 0.5],
      [1, 0.5],
      [2, 0],
    ] as const)
      b.add(x, 0, x, p);
    expect(strokeHasPressure(b.samples)).toBe(false);
  });

  it('skips exact repeats and non-finite points', () => {
    const b = new StrokeBuilder(false);
    b.add(1, 1, 0, 0.5);
    b.add(1, 1, 8, 0.5);
    b.add(Number.NaN, 1, 9, 0.5);
    b.add(2, 1, 10, 0.5);
    expect(b.count).toBe(2);
  });
});

describe('stroke helpers', () => {
  const s = { samples: [0, 0, 0, -1, 0.03, 0.04, 10, -1, 0.06, 0, 20, -1] };
  it('chord is first to last sample', () => {
    expect(strokeChord(s)).toEqual({ start: { x: 0, y: 0 }, end: { x: 0.06, y: 0 } });
    expect(sampleCount(s)).toBe(3);
  });
  it('outline is a closed polygon around the samples and never alters them', () => {
    const copy = [...s.samples];
    const o = inkOutline(s.samples, 0.002);
    expect(o.length).toBeGreaterThan(8);
    expect(s.samples).toEqual(copy);
    const xs = o.filter((_, i) => i % 2 === 0);
    expect(Math.min(...xs)).toBeLessThan(0.0005);
    expect(Math.max(...xs)).toBeGreaterThan(0.0595);
  });
  it('a single sample renders as a dot', () => {
    expect(inkOutline([0.1, 0.1, 0, -1], 0.002).length).toBeGreaterThan(4);
  });
});

describe('ink outline scale', () => {
  it('stays within about one pen width of the samples at any scale', () => {
    for (const width of [0.0005, 0.00002, 0.5]) {
      const samples: number[] = [];
      for (let i = 0; i <= 50; i++) samples.push(i * width * 2, Math.sin(i / 5) * width * 10, i * 8, -1);
      const o = inkOutline(samples, width);
      const ys = o.filter((_, i) => i % 2 === 1);
      const xs = o.filter((_, i) => i % 2 === 0);
      expect(Math.max(...ys)).toBeLessThan(width * 10 + 1.5 * width);
      expect(Math.min(...xs)).toBeGreaterThan(-1.5 * width);
      expect(Math.max(...xs)).toBeLessThan(100 * width + 1.5 * width);
    }
  });
});
