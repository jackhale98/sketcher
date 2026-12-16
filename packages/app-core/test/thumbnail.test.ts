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
