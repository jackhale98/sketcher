import { describe, expect, it } from 'vitest';
import { DEFAULT_SNAP } from '../src/snapping.ts';
import { createTool } from '../src/tools.ts';
import { at, docWith, expectValid, fakeCtx, nextPointer, seg, stroke } from './helpers.ts';

const NO_SNAP = { ...DEFAULT_SNAP, enabled: false };

describe('pen tool', () => {
  it('commits one stroke with raw samples and pen pressure', () => {
    const ctx = fakeCtx(docWith());
    const t = createTool('pen');
    t.down(ctx, at(0, 0, { kind: 'pen', pressure: 0.3, t: 1000 }));
    t.move(ctx, [
      at(0.001, 0, { kind: 'pen', pressure: 0.4, t: 1008 }),
      at(0.002, 0.001, { kind: 'pen', pressure: 0.5, t: 1016 }),
    ]);
    expect(t.readout).toMatchObject({ kind: 'freehand' });
    t.up(ctx, at(0.003, 0.001, { kind: 'pen', pressure: 0, t: 1024 }), 'up');
    expect(ctx.commits).toHaveLength(1);
    const s = ctx.doc.sketch.strokes[0]!;
    expect(s.samples.slice(0, 8)).toEqual([0, 0, 0, 0.3, 0.001, 0, 8, 0.4]);
    expect(s.pointerType).toBe('pen');
    expect(s.style.width).toBeCloseTo(2 * 0.00025, 12);
    expectValid(ctx.doc);
  });

  it('records no pressure for mouse input', () => {
    const ctx = fakeCtx(docWith());
    const t = createTool('pen');
    t.down(ctx, at(0, 0));
    t.up(ctx, at(0.01, 0), 'up');
    expect(ctx.doc.sketch.strokes[0]!.samples[3]).toBe(-1);
  });

  it('commits what was captured when the gesture is cancelled', () => {
    const ctx = fakeCtx(docWith());
    const t = createTool('pen');
    t.down(ctx, at(0, 0));
    t.move(ctx, [at(0.01, 0)]);
    t.up(ctx, null, 'cancel');
    expect(ctx.doc.sketch.strokes).toHaveLength(1);
    expect(ctx.doc.sketch.strokes[0]!.samples).toHaveLength(8);
  });

  it('abort discards (a finger stroke that became a pinch)', () => {
    const ctx = fakeCtx(docWith());
    const t = createTool('pen');
    t.down(ctx, at(0, 0, { kind: 'touch' }));
    t.abort(ctx);
    t.up(ctx, null, 'cancel');
    expect(ctx.commits).toHaveLength(0);
  });
});

describe('line tool', () => {
  it('drag creates a segment with live readout, snapped to angle and length steps', () => {
    const ctx = fakeCtx(docWith());
    const t = createTool('line');
    t.down(ctx, at(0, 0));
    t.move(ctx, [at(0.0302, 0.0011)]);
    expect(t.readout).toMatchObject({ kind: 'line' });
    t.up(ctx, at(0.0302, 0.0011), 'up');
    const p = ctx.doc.sketch.primitives[0] as { end: { x: number; y: number } };
    expect(p.end.x).toBeCloseTo(0.03, 12);
    expect(p.end.y).toBeCloseTo(0, 12);
  });

  it('snaps the start to an existing endpoint', () => {
    const a = seg(0.01, 0.01, 0.05, 0.01);
    const ctx = fakeCtx(docWith([], [a]));
    const t = createTool('line');
    t.down(ctx, at(0.0502, 0.0101));
    expect(t.snap).toMatchObject({ kind: 'endpoint', point: { x: 0.05, y: 0.01 } });
    t.up(ctx, at(0.0502, 0.04), 'up');
    expect((ctx.doc.sketch.primitives[1] as { start: unknown }).start).toEqual({ x: 0.05, y: 0.01 });
  });

  it('Alt disables snapping', () => {
    const ctx = fakeCtx(docWith());
    const t = createTool('line');
    t.down(ctx, at(0, 0));
    t.up(ctx, at(0.0302, 0.0011, { alt: true }), 'up');
    expect((ctx.doc.sketch.primitives[0] as { end: unknown }).end).toEqual({ x: 0.0302, y: 0.0011 });
  });

  it('tap, then tap again, makes a line between the two points', () => {
    const ctx = fakeCtx(docWith(), NO_SNAP);
    const t = createTool('line');
    t.down(ctx, at(0, 0));
    t.up(ctx, at(0, 0), 'up');
    expect(ctx.commits).toHaveLength(0);
    t.hover(ctx, at(0.02, 0.01));
    expect(t.preview).toMatchObject({ kind: 'segment', end: { x: 0.02, y: 0.01 } });
    nextPointer();
    t.down(ctx, at(0.02, 0.01));
    t.up(ctx, at(0.02, 0.01), 'up');
    expect(ctx.commits).toHaveLength(1);
  });
});

describe('circle and arc tools', () => {
  it('circle: centre then radius, radius snapped to the length step', () => {
    const ctx = fakeCtx(docWith());
    const t = createTool('circle');
    t.down(ctx, at(0, 0));
    t.up(ctx, at(0.01234, 0), 'up');
    expect(ctx.doc.sketch.primitives[0]).toMatchObject({ kind: 'circle', radius: expect.closeTo(0.012, 12) });
  });

  it('arc: centre → start, then sweep past 180° following the pointer', () => {
    const ctx = fakeCtx(docWith(), NO_SNAP);
    const t = createTool('arc');
    t.down(ctx, at(0, 0));
    t.up(ctx, at(0.02, 0), 'up');
    expect(ctx.commits).toHaveLength(0);
    for (const deg of [45, 90, 135, 180, 225, 270]) {
      const a = (deg * Math.PI) / 180;
      t.hover(ctx, at(0.02 * Math.cos(a), 0.02 * Math.sin(a)));
    }
    nextPointer();
    const a = (270 * Math.PI) / 180;
    t.down(ctx, at(0.02 * Math.cos(a), 0.02 * Math.sin(a)));
    t.up(ctx, at(0.02 * Math.cos(a), 0.02 * Math.sin(a)), 'up');
    const arc = ctx.doc.sketch.primitives[0] as { sweepAngle: number; radius: number; startAngle: number };
    expect(arc.radius).toBeCloseTo(0.02, 12);
    expect(arc.startAngle).toBeCloseTo(0, 12);
    expect((arc.sweepAngle * 180) / Math.PI).toBeCloseTo(270, 6);
    expectValid(ctx.doc);
  });

  it('arc: clockwise sweep is negative; Escape cancels', () => {
    const ctx = fakeCtx(docWith(), NO_SNAP);
    const t = createTool('arc');
    t.down(ctx, at(0, 0));
    t.up(ctx, at(0.02, 0), 'up');
    t.hover(ctx, at(0, -0.02));
    expect(t.readout).toMatchObject({ kind: 'arc', sweep: expect.closeTo(-Math.PI / 2, 9) });
    t.escape(ctx);
    expect(t.preview).toBeNull();
  });
});

describe('erase and select tools', () => {
  it('erases everything touched in one drag as one command', () => {
    const a = seg(0, 0, 0.02, 0);
    const s = stroke([
      [0, 0.01],
      [0.02, 0.01],
    ]);
    const keep = seg(0, 0.05, 0.02, 0.05);
    const ctx = fakeCtx(docWith([s], [a, keep]));
    const t = createTool('erase');
    t.down(ctx, at(0.01, 0));
    expect(t.hidden.has(a.id)).toBe(true);
    t.move(ctx, [at(0.01, 0.005), at(0.01, 0.01)]);
    t.up(ctx, at(0.01, 0.01), 'up');
    expect(ctx.commits).toHaveLength(1);
    expect(ctx.doc.sketch.primitives.map((p) => p.id)).toEqual([keep.id]);
    expect(ctx.doc.sketch.strokes).toHaveLength(0);
  });

  it('tap selects, box selects, tap on empty clears', () => {
    const a = seg(0, 0, 0.02, 0);
    const b = seg(0.1, 0.1, 0.12, 0.1);
    const ctx = fakeCtx(docWith([], [a, b]));
    const t = createTool('select');
    t.down(ctx, at(0.01, 0.0005));
    t.up(ctx, at(0.01, 0.0005), 'up');
    expect(ctx.selected).toEqual([a.id]);
    t.down(ctx, at(-0.01, -0.01));
    t.move(ctx, [at(0.2, 0.2)]);
    expect(t.preview?.kind).toBe('marquee');
    t.up(ctx, at(0.2, 0.2), 'up');
    expect(ctx.selected.sort()).toEqual([a.id, b.id].sort());
    t.down(ctx, at(0.5, 0.5));
    t.up(ctx, at(0.5, 0.5), 'up');
    expect(ctx.selected).toEqual([]);
  });
});

describe('calibrate tool', () => {
  it('tap on a line asks for its real length', () => {
    const a = seg(0, 0, 0.06, 0);
    const ctx = fakeCtx(docWith([], [a]));
    const t = createTool('calibrate');
    t.down(ctx, at(0.03, 0.0003));
    t.up(ctx, at(0.03, 0.0003), 'up');
    expect(ctx.calibrations).toEqual([{ referenceId: a.id, currentLength: expect.closeTo(0.06, 12) }]);
    expect(ctx.commits).toHaveLength(0);
  });

  it('drawing a reference line asks for its length without committing it yet', () => {
    const ctx = fakeCtx(docWith());
    const t = createTool('calibrate');
    t.down(ctx, at(0, 0));
    t.move(ctx, [at(0.04, 0)]);
    t.up(ctx, at(0.04, 0), 'up');
    expect(ctx.commits).toHaveLength(0);
    expect(ctx.calibrations[0]!.newSegment).toMatchObject({
      kind: 'segment',
      end: { x: expect.closeTo(0.04, 12) },
    });
  });
});

describe('arc tool with an angle step that does not divide a turn', () => {
  it.each([11, 14, 7.2, 15])('a full turn in steps of %s° is at most a full turn', (deg) => {
    for (const dir of [1, -1]) {
      const ctx = fakeCtx(docWith(), { ...DEFAULT_SNAP, angleStep: (deg * Math.PI) / 180 });
      const t = createTool('arc');
      t.down(ctx, at(0, 0));
      t.up(ctx, at(0.02, 0), 'up');
      for (let a = 0; a <= 360; a += 10) {
        const r = (dir * a * Math.PI) / 180;
        t.hover(ctx, at(0.02 * Math.cos(r), 0.02 * Math.sin(r)));
      }
      nextPointer();
      t.down(ctx, at(0.02, 0));
      t.up(ctx, at(0.02, 0), 'up');
      const arc = ctx.doc.sketch.primitives[0] as { sweepAngle: number };
      expect(Math.abs(arc.sweepAngle)).toBeCloseTo(2 * Math.PI, 9);
      expectValid(ctx.doc);
    }
  });
});
