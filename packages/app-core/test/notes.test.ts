import { describe, expect, it } from 'vitest';
import { deletionClosure, makePartCommand } from '../src/bodies.ts';
import { calibrationParts } from '../src/calibration.ts';
import { applyCommand } from '../src/commands.ts';
import { addNoteCommand, noteAt, noteWorld } from '../src/notes.ts';
import { docWith, expectValid, seg } from './helpers.ts';

describe('notes (M6)', () => {
  it('a note on a part moves with it, goes with it, and undoes in one step', () => {
    const bar = seg(0, 0, 0.1, 0);
    let d = docWith([], [bar]);
    const P = makePartCommand(d, [bar.id])!;
    d = applyCommand(d, P.command).doc;
    const n = addNoteCommand(d, { x: 0.05, y: 0.01 }, '  Bearing here  ', P.bodyId)!;
    const applied = applyCommand(d, n.command);
    const d1 = applied.doc;
    expectValid(d1);
    expect(d1.annotations).toHaveLength(1);
    expect(d1.annotations![0]!.text).toBe('Bearing here');
    // Undo leaves no trace (not even an empty list).
    expect(applyCommand(d1, applied.inverse).doc).not.toHaveProperty('annotations');
    // Move the part: the note follows.
    const body = d1.model.bodies.find((b) => b.id === P.bodyId)!;
    const moved = applyCommand(d1, {
      type: 'replace',
      items: { bodies: [{ ...body, pose: { ...body.pose, x: body.pose.x + 0.02 } }] },
    }).doc;
    expect(noteWorld(moved, moved.annotations![0]!).x).toBeCloseTo(0.07, 12);
    // Delete the part: its note goes too.
    expect(deletionClosure(d1, [P.bodyId]).has(n.id)).toBe(true);
  });

  it('a loose note stays put; taps find it by its dot or its label; empty text adds nothing', () => {
    const d0 = docWith([], [seg(0, 0, 0.1, 0)]);
    const n = addNoteCommand(d0, { x: 0.02, y: 0.03 }, 'Check fit', null)!;
    const d = applyCommand(d0, n.command).doc;
    const mpp = 0.00025;
    expect(noteAt(d, { x: 0.02, y: 0.03 }, mpp)).toBe(n.id);
    expect(noteAt(d, { x: 0.02 + 30 * mpp, y: 0.03 + 16 * mpp }, mpp)).toBe(n.id); // on the label, above right
    expect(noteAt(d, { x: 0.02 - 30 * mpp, y: 0.03 }, mpp)).toBeNull();
    expect(addNoteCommand(d0, { x: 0, y: 0 }, '   ', null)).toBeNull();
  });

  it('calibration scales loose notes about the reference, like the drawing', () => {
    const ref = seg(0, 0, 0.1, 0);
    let d = docWith([], [ref]);
    d = applyCommand(d, addNoteCommand(d, { x: 0.05, y: 0.02 }, 'Mid', null)!.command).doc;
    const r = calibrationParts(d, ref.id, 0.2, '2026-12-15T00:00:00Z');
    const a = r.parts.annotations![0]!.at;
    expect(a.x).toBeCloseTo(0.1, 12);
    expect(a.y).toBeCloseTo(0.04, 12);
  });
});
