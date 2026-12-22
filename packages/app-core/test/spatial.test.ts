import { describe, expect, it } from 'vitest';
import { applyCommand } from '../src/commands.ts';
import { boxesOverlap } from '../src/geometry.ts';
import { DEFAULT_SNAP, snapLineEnd, snapPoint, snapRadius } from '../src/snapping.ts';
import { entitiesInside, GridIndex, hitAll, hitTest, SceneIndex } from '../src/spatial.ts';
import { docWith, seg, stroke } from './helpers.ts';

describe('GridIndex', () => {
  it('finds overlapping boxes and forgets removed ones', () => {
    const g = new GridIndex(1);
    g.insert('a', { minX: 0, minY: 0, maxX: 0.5, maxY: 0.5 });
    g.insert('b', { minX: 3, minY: 3, maxX: 4, maxY: 4 });
    expect(g.query({ minX: 0.4, minY: 0.4, maxX: 0.6, maxY: 0.6 })).toEqual(['a']);
    g.remove('a');
    expect(g.query({ minX: -10, minY: -10, maxX: 10, maxY: 10 })).toEqual(['b']);
  });
  it('handles huge boxes without visiting millions of cells', () => {
    const g = new GridIndex(0.001);
    g.insert('far', { minX: -1000, minY: -1000, maxX: 1000, maxY: 1000 });
    expect(g.query({ minX: 0, minY: 0, maxX: 0.001, maxY: 0.001 })).toEqual(['far']);
  });
});

describe('SceneIndex', () => {
  it('stays in sync with an immutable document by identity', () => {
    const a = seg(0, 0, 0.01, 0);
    const d0 = docWith([], [a]);
    const idx = new SceneIndex();
    idx.sync(d0);
    expect(idx.size).toBe(1);
    const d1 = applyCommand(d0, {
      type: 'add',
      strokes: [
        stroke([
          [0.1, 0.1],
          [0.11, 0.1],
        ]),
      ],
    }).doc;
    idx.sync(d1);
    expect(idx.size).toBe(2);
    const moved = { ...a, end: { x: 0.5, y: 0 } };
    const d2 = applyCommand(d1, { type: 'replacePrimitive', value: moved }).doc;
    idx.sync(d2);
    expect(idx.query({ minX: 0.4, minY: -0.01, maxX: 0.6, maxY: 0.01 })).toEqual([a.id]);
    idx.sync(applyCommand(d2, { type: 'remove', ids: [a.id] }).doc);
    expect(idx.size).toBe(1);
  });
});

describe('hit testing', () => {
  const line = seg(0, 0, 0.1, 0);
  const s = stroke(
    [
      [0, 0.05],
      [0.1, 0.05],
    ],
    0.002,
  );
  const circle = {
    kind: 'circle' as const,
    id: '01JFM8Q7ZX000000000000000C',
    center: { x: 0.2, y: 0 },
    radius: 0.02,
  };
  const arc = {
    kind: 'arc' as const,
    id: '01JFM8Q7ZX000000000000000A',
    center: { x: 0.3, y: 0 },
    radius: 0.02,
    startAngle: 0,
    sweepAngle: Math.PI / 2,
  };
  const d = docWith([s], [line, circle, arc]);
  const idx = new SceneIndex();
  idx.sync(d);

  it('hits segments, strokes (including ink width), circles and arcs', () => {
    expect(hitTest(idx, { x: 0.05, y: 0.001 }, 0.002)).toBe(line.id);
    expect(hitTest(idx, { x: 0.05, y: 0.0515 }, 0.001)).toBe(s.id); // 1.5 mm from the centreline, 0.5 mm from the ink edge
    expect(hitTest(idx, { x: 0.05, y: 0.0525 }, 0.001)).toBeNull();
    expect(hitTest(idx, { x: 0.22, y: 0.0005 }, 0.002)).toBe(circle.id);
    expect(hitTest(idx, { x: 0.3, y: 0.0205 }, 0.002)).toBe(arc.id);
    expect(hitTest(idx, { x: 0.3, y: -0.02 }, 0.002)).toBeNull(); // outside the arc's sweep
    expect(hitTest(idx, { x: 0.5, y: 0.5 }, 0.002)).toBeNull();
  });

  it('erases everything within the radius and selects what lies inside a box', () => {
    expect(hitAll(idx, { x: 0.05, y: 0.025 }, 0.03).sort()).toEqual([line.id, s.id].sort());
    expect(entitiesInside(idx, { minX: -0.01, minY: -0.01, maxX: 0.11, maxY: 0.01 })).toEqual([line.id]);
  });
});

describe('snapping', () => {
  const a = seg(0, 0, 0.04, 0);
  const idx = new SceneIndex();
  idx.sync(docWith([], [a]));
  const mpp = 0.00025;

  it('snaps to endpoints and midpoints within the radius', () => {
    expect(snapPoint({ x: 0.0405, y: 0.0005 }, idx, DEFAULT_SNAP, mpp)).toMatchObject({
      point: { x: 0.04, y: 0 },
      target: { kind: 'endpoint' },
    });
    expect(snapPoint({ x: 0.0201, y: 0.0008 }, idx, DEFAULT_SNAP, mpp).target?.kind).toBe('midpoint');
    expect(snapPoint({ x: 0.0201, y: 0.01 }, idx, DEFAULT_SNAP, mpp).target).toBeUndefined();
  });

  it('rounds a free line end to angle and length steps', () => {
    const r = snapLineEnd({ x: 0.1, y: 0.1 }, { x: 0.1 + 0.02032, y: 0.1 + 0.0118 }, idx, DEFAULT_SNAP, mpp);
    const len = Math.hypot(r.point.x - 0.1, r.point.y - 0.1);
    const ang = (Math.atan2(r.point.y - 0.1, r.point.x - 0.1) * 180) / Math.PI;
    expect(len).toBeCloseTo(0.023, 12);
    expect(ang).toBeCloseTo(30, 9);
    expect(r).toMatchObject({ angleSnapped: true, lengthSnapped: true });
  });

  it('does nothing when disabled', () => {
    const off = { ...DEFAULT_SNAP, enabled: false };
    expect(snapLineEnd({ x: 0, y: 0 }, { x: 0.0123, y: 0.0045 }, idx, off, mpp).point).toEqual({
      x: 0.0123,
      y: 0.0045,
    });
    expect(snapRadius(0.01234, off)).toBe(0.01234);
    expect(snapRadius(0.01234, DEFAULT_SNAP)).toBeCloseTo(0.012, 12);
  });
});

describe('a view wider than the grid is worth walking', () => {
  it('GridIndex.query agrees with brute force at every box size', () => {
    let seed = 3;
    const R = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const g = new GridIndex(0.01);
    const boxes = Array.from({ length: 200 }, (_, i) => {
      const [x, y, w] = [R() * 4 - 2, R() * 4 - 2, R() * (i % 20 ? 0.1 : 3)];
      const b = { minX: x, minY: y, maxX: x + w, maxY: y + w / 2 };
      g.insert(String(i), b);
      return b;
    });
    for (const size of [0.02, 0.5, 0.99, 1.01, 3, 100]) {
      for (let k = 0; k < 10; k++) {
        const q = { minX: R() * 4 - 2, minY: R() * 4 - 2, maxX: 0, maxY: 0 };
        q.maxX = q.minX + size;
        q.maxY = q.minY + size;
        const want = boxes.flatMap((b, i) => (boxesOverlap(b, q) ? [String(i)] : []));
        expect(g.query(q).sort(), `size ${size}`).toEqual(want.sort());
      }
    }
  });

  it('everything on the sheet is still drawn and selectable zoomed far out', () => {
    const [a, b] = [seg(0, 0, 0.05, 0), seg(0, 0.02, 0.05, 0.02)];
    const d = docWith([], [a, b]);
    const idx = new SceneIndex();
    idx.sync(d);
    for (const zoom of [1, 0.2, 0.15, 0.1, 0.01]) {
      const [w, h] = [(1400 * 0.00025) / zoom, (900 * 0.00025) / zoom];
      const view = { minX: -w / 2, minY: -h / 2, maxX: w / 2, maxY: h / 2 };
      expect(idx.visible(view).sort(), `zoom ${zoom}`).toEqual([a.id, b.id].sort());
      expect(entitiesInside(idx, view).sort(), `zoom ${zoom}`).toEqual([a.id, b.id].sort());
    }
  });
});
