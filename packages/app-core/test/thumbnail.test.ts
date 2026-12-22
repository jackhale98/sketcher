import { describe, expect, it } from 'vitest';
import type { Primitive } from '@mechsketch/schema';
import { ulid } from '../src/ids.ts';
import { sketchThumbnail } from '../src/thumbnail.ts';
import { docWith } from './helpers.ts';

describe('sketch thumbnail', () => {
  it('fits the drawing into the box, y flipped', () => {
    const seg: Primitive = { kind: 'segment', id: ulid(), start: { x: 0, y: 0 }, end: { x: 0.1, y: 0.05 } };
    const t = sketchThumbnail(docWith([], [seg]), 160, 104, 10)!;
    // 0.1 × 0.05 m into 140 × 84: k = 1400; centred: x 10…150, y 87…17.
    expect(t.lines).toBe('M10 87L150 17');
    expect(t.ink).toBe('');
  });

  it('an empty sketch has no picture', () => {
    expect(sketchThumbnail(docWith([], []))).toBeNull();
  });
});

describe('arcs in thumbnails', () => {
  const arc = (sweepAngle: number): Primitive => ({
    kind: 'arc',
    id: ulid(),
    center: { x: 0, y: 0 },
    radius: 0.01,
    startAngle: 0.3,
    sweepAngle,
  });

  it('a full turn, or as good as, is drawn as a circle; others as arcs', () => {
    const full = sketchThumbnail(docWith([], [arc(2 * Math.PI)]))!;
    expect(full.lines).toBe('M38 52a42 42 0 1 0 84 0a42 42 0 1 0 -84 0');
    expect(sketchThumbnail(docWith([], [arc(-2 * Math.PI + 1e-5)]))!.lines).toBe(full.lines);
    expect(sketchThumbnail(docWith([], [arc(5)]))!.lines).toMatch(/^M\S+ \S+A42 42 0 1 0 /);
    // A tiny arc must not become a circle.
    expect(sketchThumbnail(docWith([], [arc(1e-5)]))!.lines).not.toContain('a42');
  });
});
