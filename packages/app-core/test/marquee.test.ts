import { describe, expect, it } from 'vitest';
import type { Primitive } from '@mechsketch/schema';
import { arcTouchesBox, segmentTouchesBox } from '../src/geometry.ts';
import { ulid } from '../src/ids.ts';
import { SelectTool } from '../src/tools.ts';
import { at, docWith, fakeCtx, nextPointer, seg, stroke } from './helpers.ts';

const box = { minX: 0, minY: 0, maxX: 0.01, maxY: 0.01 };

describe('touch tests', () => {
  it('segments: an end inside, crossing an edge, or passing by', () => {
    expect(segmentTouchesBox({ x: 0.005, y: 0.005 }, { x: 0.05, y: 0.05 }, box)).toBe(true);
    expect(segmentTouchesBox({ x: -0.01, y: 0.005 }, { x: 0.02, y: 0.005 }, box)).toBe(true); // straight through
    expect(segmentTouchesBox({ x: -0.01, y: 0.02 }, { x: 0.02, y: 0.015 }, box)).toBe(false);
    expect(segmentTouchesBox({ x: -0.01, y: 0.01 }, { x: 0.02, y: 0.01 }, box)).toBe(true); // along an edge
  });

  it('circles: outline through the box touches; a box inside the circle does not', () => {
    expect(arcTouchesBox({ x: 0.02, y: 0.005 }, 0.012, 0, 2 * Math.PI, box)).toBe(true);
    expect(arcTouchesBox({ x: 0.005, y: 0.005 }, 0.05, 0, 2 * Math.PI, box)).toBe(false);
    expect(arcTouchesBox({ x: 0.02, y: 0.005 }, 0.012, 0, Math.PI / 4, box)).toBe(false); // the arc misses
  });
});

describe('selection box direction (CAD convention)', () => {
  /** A line fully inside the box, a line crossing it, a stroke crossing it, a circle outside. */
  function scene() {
    const inside = seg(0.002, 0.002, 0.008, 0.002);
    const crossing = seg(-0.005, 0.006, 0.02, 0.006);
    const ink = stroke([
      [0.005, 0.015],
      [0.005, 0.008],
      [0.006, -0.004],
    ]);
    const far: Primitive = { kind: 'circle', id: ulid(), center: { x: 0.05, y: 0.05 }, radius: 0.005 };
    return { d: docWith([ink], [inside, crossing, far]), inside, crossing, ink, far };
  }

  it('left to right (window) selects only what the box encloses', () => {
    const { d, inside } = scene();
    const ctx = fakeCtx(d);
    const t = new SelectTool();
    t.down(ctx, at(0, 0.01));
    t.move(ctx, [at(0.01, 0)]);
    expect(t.preview).toMatchObject({ kind: 'marquee', crossing: false });
    t.up(ctx, at(0.01, 0), 'up');
    expect(ctx.selected).toEqual([inside.id]);
  });

  it('right to left (crossing) selects everything it touches', () => {
    const { d, inside, crossing, ink } = scene();
    nextPointer();
    const ctx = fakeCtx(d);
    const t = new SelectTool();
    t.down(ctx, at(0.01, 0.01));
    t.move(ctx, [at(0, 0)]);
    expect(t.preview).toMatchObject({ kind: 'marquee', crossing: true });
    t.up(ctx, at(0, 0), 'up');
    expect(new Set(ctx.selected)).toEqual(new Set([inside.id, crossing.id, ink.id]));
  });
});

describe('lasso (M6)', () => {
  it('a freehand loop selects what it mostly encloses, and only that', () => {
    const a = seg(0.002, 0.002, 0.008, 0.002);
    const b = stroke([
      [0.003, 0.006],
      [0.006, 0.007],
      [0.009, 0.006],
    ]);
    // Clipped at one end by the loop: 3 of 9 points outside, so not selected.
    const c = seg(0.004, 0.009, 0.016, 0.009);
    const d = docWith([b], [a, c]);
    nextPointer();
    const ctx = fakeCtx(d);
    const t = new SelectTool();
    t.area = 'lasso';
    const loop: [number, number][] = [
      [0, 0],
      [0.012, -0.001],
      [0.012, 0.0085],
      [0.006, 0.0095],
      [0, 0.0085],
    ];
    t.down(ctx, at(...loop[0]!));
    t.move(
      ctx,
      loop.slice(1).map((q) => at(...q)),
    );
    expect(t.preview).toMatchObject({ kind: 'lasso' });
    t.up(ctx, at(0.0001, 0.0001), 'up');
    expect(new Set(ctx.selected)).toEqual(new Set([a.id, b.id]));
  });
});
