import { describe, expect, it } from 'vitest';
import { applyCommand } from '../src/commands.ts';
import { createDocument } from '../src/document.ts';
import { History } from '../src/history.ts';
import { ULID_PATTERN, ulid } from '../src/ids.ts';
import { docWith, expectValid, seg, stroke, T0 } from './helpers.ts';

describe('ulid', () => {
  it('matches the schema pattern and sorts in creation order, even within one millisecond', () => {
    const ids = Array.from({ length: 200 }, () => ulid(1_800_000_000_000));
    for (const id of ids) expect(id).toMatch(ULID_PATTERN);
    expect([...ids].sort()).toEqual(ids);
    expect(new Set(ids).size).toBe(200);
  });
});

describe('createDocument', () => {
  it('creates a schema-valid uncalibrated document with a ground body', () => {
    const d = createDocument({ now: T0 });
    expectValid(d);
    expect(d.scale.status).toBe('uncalibrated');
    expect(d.model.bodies[0]!.id).toBe(d.model.groundBodyId);
  });
  it('creates a declared-scale document', () => {
    const d = createDocument({ declaredRatio: 2 });
    expectValid(d);
    expect(d.scale).toMatchObject({ status: 'declared' });
    expect(d.scale.nominalMetresPerCssPx).toBeCloseTo((2 * 0.0254) / 96, 15);
  });
});

describe('commands', () => {
  it('add then its inverse restores the original exactly', () => {
    const d0 = docWith(
      [
        stroke([
          [0, 0],
          [0.01, 0],
        ]),
      ],
      [seg(0, 0, 0.02, 0)],
    );
    const r = applyCommand(
      d0,
      {
        type: 'add',
        strokes: [
          stroke([
            [1, 1],
            [2, 2],
          ]),
        ],
        primitives: [seg(0, 1, 1, 1)],
      },
      T0,
    );
    expectValid(r.doc);
    expect(r.doc.sketch.strokes).toHaveLength(2);
    const back = applyCommand(r.doc, r.inverse, T0).doc;
    expect(back.sketch).toEqual(d0.sketch);
  });

  it('remove restores items at their original positions', () => {
    const s = [
      stroke([
        [0, 0],
        [1, 0],
      ]),
      stroke([
        [0, 1],
        [1, 1],
      ]),
      stroke([
        [0, 2],
        [1, 2],
      ]),
    ];
    const d0 = docWith(s);
    const r = applyCommand(d0, { type: 'remove', ids: [s[0]!.id, s[2]!.id] }, T0);
    expect(r.doc.sketch.strokes.map((x) => x.id)).toEqual([s[1]!.id]);
    const back = applyCommand(r.doc, r.inverse, T0).doc;
    expect(back.sketch.strokes.map((x) => x.id)).toEqual(s.map((x) => x.id));
  });

  it('rejects duplicate ids on add', () => {
    const p = seg(0, 0, 1, 0);
    const d0 = docWith([], [p]);
    expect(() => applyCommand(d0, { type: 'add', primitives: [p] })).toThrow(/already exists/);
  });

  it('replacePrimitive and replaceParts invert exactly', () => {
    const p = seg(0, 0, 0.05, 0);
    const d0 = docWith([], [p]);
    const r1 = applyCommand(
      d0,
      { type: 'replacePrimitive', value: { ...p, typedLength: 0.06 } as typeof p },
      T0,
    );
    expect(applyCommand(r1.doc, r1.inverse, T0).doc.sketch.primitives[0]).toBe(p);
    const r2 = applyCommand(
      d0,
      { type: 'replaceParts', parts: { units: { ...d0.units, length: 'in' } } },
      T0,
    );
    expect(r2.doc.units.length).toBe('in');
    expect(applyCommand(r2.doc, r2.inverse, T0).doc.units).toBe(d0.units);
  });

  it('batch applies in order and inverts in reverse order', () => {
    const a = seg(0, 0, 1, 0);
    const d0 = docWith();
    const r = applyCommand(
      d0,
      {
        type: 'batch',
        commands: [
          { type: 'add', primitives: [a] },
          { type: 'remove', ids: [a.id] },
        ],
      },
      T0,
    );
    expect(r.doc.sketch.primitives).toHaveLength(0);
    expect(applyCommand(r.doc, r.inverse, T0).doc.sketch.primitives).toHaveLength(0);
  });

  it('stamps modifiedAt', () => {
    const d0 = docWith();
    const later = new Date('2027-01-01T00:00:00.000Z');
    expect(applyCommand(d0, { type: 'add', primitives: [seg(0, 0, 1, 1)] }, later).doc.modifiedAt).toBe(
      later.toISOString(),
    );
  });
});

describe('History', () => {
  it('undo and redo walk the same documents', () => {
    const h = new History(docWith());
    const s1 = h.execute({ type: 'add', primitives: [seg(0, 0, 1, 0)] }, 'Draw line').doc;
    const s2 = h.execute(
      {
        type: 'add',
        strokes: [
          stroke([
            [0, 0],
            [1, 1],
          ]),
        ],
      },
      'Draw stroke',
    ).doc;
    expect(h.undoLabel).toBe('Draw stroke');
    expect(h.undo()!.doc.sketch).toEqual(s1.sketch);
    expect(h.redoLabel).toBe('Draw stroke');
    expect(h.redo()!.doc.sketch).toEqual(s2.sketch);
    h.undo();
    h.undo();
    expect(h.canUndo).toBe(false);
    expect(h.doc.sketch.primitives).toHaveLength(0);
    h.execute({ type: 'add', primitives: [seg(0, 0, 2, 0)] }, 'Draw line');
    expect(h.canRedo).toBe(false);
  });
});
