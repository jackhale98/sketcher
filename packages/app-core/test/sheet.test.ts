import { describe, expect, it } from 'vitest';
import type { Measurement } from '@mechsketch/schema';
import { makePartCommand } from '../src/bodies.ts';
import { calibrationReference } from '../src/calibration.ts';
import { applyCommand, inverseViewHint } from '../src/commands.ts';
import { applyViewHint, bodyPointToWorld } from '../src/coords.ts';
import { evaluateAll } from '../src/measure.ts';
import { addNoteCommand, noteWorld } from '../src/notes.ts';
import {
  dimensionOnReference,
  findScaleDimension,
  scaleDimensionFor,
  setOriginCommand,
} from '../src/sheet.ts';
import { docWith, expectValid, seg, stroke } from './helpers.ts';

function sheet() {
  const a = seg(0.01, 0.02, 0.05, 0.02);
  const b = seg(0.05, 0.02, 0.05, 0.06);
  const ink = stroke([
    [0.1, 0.1],
    [0.12, 0.11],
  ]);
  let d = docWith([ink], [a, b]);
  const P = makePartCommand(d, [b.id], 'Arm')!;
  d = applyCommand(d, P.command).doc;
  const pos: Measurement = {
    kind: 'position',
    id: '0000000000000000000000000A',
    name: 'P',
    point: { kind: 'world', x: 0.03, y: 0.04 },
  };
  const dist: Measurement = {
    kind: 'distance',
    id: '0000000000000000000000000B',
    name: 'D',
    from: { kind: 'primitivePoint', primitiveId: a.id, role: 'start' },
    to: { kind: 'primitivePoint', primitiveId: b.id, role: 'end' },
  };
  d = applyCommand(d, { type: 'add', measurements: [pos, dist] }).doc;
  return { d, a, b, ink, part: P.bodyId };
}

describe('set origin', () => {
  it('moves all content rigidly so the point becomes (0, 0); distances are unchanged', () => {
    const { d, a, b, part } = sheet();
    const o = { x: 0.01, y: 0.02 }; // the start of segment a
    const cmd = setOriginCommand(d, o)!;
    const r = applyCommand(d, cmd);
    expectValid(r.doc);
    const before = evaluateAll(d);
    const after = evaluateAll(r.doc);
    const pa = r.doc.sketch.primitives.find((p) => p.id === a.id)!;
    expect(pa.kind === 'segment' && pa.start).toEqual({ x: 0, y: 0 });
    // Owned geometry moves through its part's pose; the part's local geometry is untouched.
    const body = r.doc.model.bodies.find((x) => x.id === part)!;
    const pb = r.doc.sketch.primitives.find((p) => p.id === b.id)!;
    expect(pb).toEqual(d.sketch.primitives.find((p) => p.id === b.id));
    const w = pb.kind === 'segment' ? bodyPointToWorld(body.pose, pb.end.x, pb.end.y) : null;
    expect(w!.x).toBeCloseTo(0.04, 15);
    expect(w!.y).toBeCloseTo(0.04, 15);
    // Distances keep their values; positions read from the new origin.
    expect(after.get('0000000000000000000000000B')!.scalar).toBeCloseTo(
      before.get('0000000000000000000000000B')!.scalar!,
      15,
    );
    const p = after.get('0000000000000000000000000A')!.value;
    expect(p?.kind).toBe('position');
    if (p?.kind === 'position') {
      expect(p.x).toBeCloseTo(0.02, 15);
      expect(p.y).toBeCloseTo(0.02, 15);
    }
    // Strokes and the ground move too.
    expect(r.doc.sketch.strokes[0]!.samples[0]).toBeCloseTo(0.09, 15);
    // Undo restores everything exactly.
    expect(applyCommand(r.doc, r.inverse).doc).toEqual({ ...d, modifiedAt: expect.any(String) });
  });

  it('carries a view hint that keeps content still on screen, with an exact inverse', () => {
    const { d } = sheet();
    const cmd = setOriginCommand(d, { x: 0.03, y: -0.01 })!;
    const r = applyCommand(d, cmd);
    const v = { centerX: 0.05, centerY: 0.05, zoom: 1, metresPerCssPx: 0.00025, width: 400, height: 300 };
    const moved = applyViewHint(v as never, r.viewHint!);
    expect(moved.centerX).toBeCloseTo(0.02, 15);
    expect(moved.centerY).toBeCloseTo(0.06, 15);
    const back = applyViewHint(moved, inverseViewHint(r.viewHint!));
    expect(back.centerX).toBeCloseTo(0.05, 15);
    expect(back.centerY).toBeCloseTo(0.05, 15);
  });

  it('is a no-op at the current origin', () => {
    expect(setOriginCommand(sheet().d, { x: 0, y: 0 })).toBeNull();
  });
});

describe('scale dimension', () => {
  it('is pinned on the reference and recalibrates the sheet when its length changes', () => {
    const { d: d0, a } = sheet();
    const dim = scaleDimensionFor(d0, a.id)!;
    const now = d0.createdAt;
    let d = applyCommand(d0, {
      type: 'batch',
      commands: [
        // Dimension first, so calibration scales it with everything else.
        { type: 'add', measurements: [dim] },
        { type: 'calibrate', referenceId: a.id, realLength: 0.1, appliedAt: now },
      ],
    }).doc;
    expectValid(d);
    expect(findScaleDimension(d)?.id).toBe(dim.id);
    expect(evaluateAll(d).get(dim.id)!.scalar).toBeCloseTo(0.1, 12);
    // Editing the dimension = calibrating again to the new length: the whole sheet scales.
    const other = evaluateAll(d).get('0000000000000000000000000B')!.scalar!;
    d = applyCommand(d, { type: 'calibrate', referenceId: a.id, realLength: 0.2, appliedAt: now }).doc;
    expect(evaluateAll(d).get(dim.id)!.scalar).toBeCloseTo(0.2, 12);
    expect(evaluateAll(d).get('0000000000000000000000000B')!.scalar).toBeCloseTo(other * 2, 12);
    expect(findScaleDimension(d)?.id).toBe(dim.id);
  });

  it('works for a freehand reference (its chord)', () => {
    const { d: d0, ink } = sheet();
    const dim = scaleDimensionFor(d0, ink.id)!;
    expect(dim.kind === 'distance' && dim.from.kind).toBe('world');
    const d = applyCommand(d0, {
      type: 'batch',
      commands: [
        { type: 'add', measurements: [dim] },
        { type: 'calibrate', referenceId: ink.id, realLength: 0.05, appliedAt: d0.createdAt },
      ],
    }).doc;
    expect(findScaleDimension(d)?.id).toBe(dim.id);
    expect(evaluateAll(d).get(dim.id)!.scalar).toBeCloseTo(0.05, 12);
  });

  it('is absent before calibration', () => {
    expect(findScaleDimension(sheet().d)).toBeNull();
  });
});

describe('set origin and notes', () => {
  it('loose notes move with the drawing; notes on a part move with the part', () => {
    const { d: d0, part } = sheet();
    let d = applyCommand(d0, addNoteCommand(d0, { x: 0.1, y: 0.1 }, 'Loose', null)!.command).doc;
    d = applyCommand(d, addNoteCommand(d, { x: 0.05, y: 0.04 }, 'On the arm', part)!.command).doc;
    const r = applyCommand(d, setOriginCommand(d, { x: 0.1, y: 0.1 })!);
    expectValid(r.doc);
    const [loose, owned] = r.doc.annotations!.map((a) => noteWorld(r.doc, a));
    expect(loose).toEqual({ x: 0, y: 0 });
    expect(owned!.x).toBeCloseTo(-0.05, 12);
    expect(owned!.y).toBeCloseTo(-0.06, 12);
    expect(applyCommand(r.doc, r.inverse).doc.annotations).toEqual(d.annotations);
  });
});

describe('scale from a line or stroke of a part', () => {
  it('the dimension is on it in the world, is found again, and rescales the sheet', () => {
    const line = seg(0.1, 0.1, 0.14, 0.13);
    const ink = stroke([
      [0.2, 0.1],
      [0.23, 0.14],
    ]);
    let d = docWith([ink], [line]);
    for (const id of [line.id, ink.id]) {
      const P = makePartCommand(d, [id])!;
      d = applyCommand(d, P.command).doc;
    }
    // Not at the origin and not upright, so part and world coordinates differ in every way.
    d = {
      ...d,
      model: {
        ...d.model,
        bodies: d.model.bodies.map((b) =>
          b.id === d.model.groundBodyId ? b : { ...b, pose: { ...b.pose, theta: 0.5 } },
        ) as typeof d.model.bodies,
      },
    };
    for (const id of [line.id, ink.id]) {
      const ref = calibrationReference(d, id)!;
      expect(ref.length).toBeCloseTo(0.05, 12);
      const dim = scaleDimensionFor(d, id)!;
      let e = applyCommand(d, { type: 'add', measurements: [dim] }).doc;
      expect(dimensionOnReference(e, id)?.id).toBe(dim.id);
      if (dim.kind === 'distance' && dim.from.kind === 'world')
        expect({ x: dim.from.x, y: dim.from.y }).toEqual(ref.origin);
      for (const realLength of [0.2, 0.1]) {
        e = applyCommand(e, { type: 'calibrate', referenceId: id, realLength, appliedAt: d.createdAt }).doc;
        expectValid(e);
        expect(findScaleDimension(e)?.id).toBe(dim.id);
        expect(evaluateAll(e).get(dim.id)!.scalar).toBeCloseTo(realLength, 12);
      }
      // The scale is about the reference's start, which stays put.
      const now = calibrationReference(e, id)!;
      expect(now.origin.x).toBeCloseTo(ref.origin.x, 12);
      expect(now.origin.y).toBeCloseTo(ref.origin.y, 12);
    }
  });
});
