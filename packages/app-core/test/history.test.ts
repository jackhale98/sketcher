import { describe, expect, it } from 'vitest';
import type { Primitive } from '@mechsketch/schema';
import { History } from '../src/history.ts';
import { ulid } from '../src/ids.ts';
import { docWith } from './helpers.ts';

describe('History.mergeLast', () => {
  it('folds the last entries into one undo step, in order, and redoes them together', () => {
    const a: Primitive = { kind: 'segment', id: ulid(), start: { x: 0, y: 0 }, end: { x: 1, y: 0 } };
    const b: Primitive = { kind: 'segment', id: ulid(), start: { x: 0, y: 1 }, end: { x: 1, y: 1 } };
    const doc = docWith([], []);
    const h = new History(doc);
    h.execute({ type: 'add', primitives: [a] }, 'Add a');
    h.execute({ type: 'add', primitives: [b] }, 'Add b');
    h.execute({ type: 'remove', ids: [a.id] }, 'Remove a');
    expect(h.depth).toBe(3);
    h.mergeLast(2, 'Add b, remove a');
    expect(h.depth).toBe(2);
    expect(h.undoLabel).toBe('Add b, remove a');
    h.undo();
    expect(h.doc.sketch.primitives.map((p) => p.id)).toEqual([a.id]);
    h.redo();
    expect(h.doc.sketch.primitives.map((p) => p.id)).toEqual([b.id]);
    h.mergeLast(5, 'too many'); // ignored
    expect(h.depth).toBe(2);
  });
});
