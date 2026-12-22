import { describe, expect, it } from 'vitest';
import type { Measurement, Primitive, Underlay } from '@mechsketch/schema';
import { CommandError, type Command } from '../src/commands.ts';
import { History } from '../src/history.ts';
import { ulid } from '../src/ids.ts';
import { docWith, seg, stroke } from './helpers.ts';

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

describe('History.execute refuses what could not be opened again', () => {
  const start = () => {
    const h = new History(
      docWith(
        [
          stroke([
            [0, 0],
            [0.1, 0],
          ]),
        ],
        [seg(0, 0, 0.1, 0)],
      ),
    );
    h.execute({ type: 'add', primitives: [seg(0, 0.1, 0.1, 0.1)] }, 'Add line');
    h.undo();
    return h;
  };
  /** Nothing moved: not the document, not undo, not redo. */
  const refused = (h: History, cmd: Command, words: RegExp) => {
    const doc = h.doc;
    const depth = h.depth;
    expect(() => h.execute(cmd, 'Try')).toThrow(CommandError);
    expect(() => h.execute(cmd, 'Try')).toThrow(words);
    expect(h.doc).toBe(doc);
    expect(h.depth).toBe(depth);
    expect(h.redoLabel).toBe('Add line');
  };

  it('a value that is not a number', () => {
    const h = start();
    const photo: Underlay = {
      id: ulid(),
      source: { kind: 'blob', blobId: ulid(), mediaType: 'image/png' },
      imageSize: { width: 1, height: 1 },
      transform: { x: 0, y: 0, theta: Number.NaN, metresPerImagePx: 0.001 },
      opacity: 1,
      locked: false,
      hidden: false,
    };
    refused(h, { type: 'add', underlays: [photo] }, /not a number/);
    const m: Measurement = {
      kind: 'position',
      id: ulid(),
      name: 'Tip',
      point: { kind: 'world', x: 0, y: 0 },
      target: { op: '<=', value: Number.POSITIVE_INFINITY },
    };
    refused(h, { type: 'add', measurements: [m] }, /not a number/);
    refused(h, { type: 'add', primitives: [seg(0, 0, Number.NaN, 0)] }, /not a number/);
  });

  it('a name past its limit, a value out of range, a reference to nothing', () => {
    const h = start();
    refused(h, { type: 'replaceParts', parts: { title: 'x'.repeat(201) } }, /at most 200 characters/);
    refused(
      h,
      { type: 'add', primitives: [{ kind: 'circle', id: ulid(), center: { x: 0, y: 0 }, radius: 0 }] },
      /outside the range/,
    );
    refused(h, { type: 'add', primitives: [seg(0, 0, 1, 0, { ownerBodyId: ulid() })] }, /not there/);
  });

  it('keeps a document that was already broken editable, and undo works', () => {
    const line = seg(0, 0, 0.1, 0, { sourceStrokeIds: [ulid()] });
    const h = new History(docWith([], [line]));
    h.execute({ type: 'add', primitives: [seg(0, 1, 1, 1)] }, 'Add line');
    expect(h.undo()).not.toBeNull();
    expect(h.doc.sketch.primitives).toEqual([line]);
  });
});

describe('History.adopt', () => {
  it('gives the document another id and title in place, keeping undo and redo', () => {
    const h = new History(docWith());
    h.execute({ type: 'add', primitives: [seg(0, 0, 1, 0)] }, 'Add a');
    h.execute({ type: 'add', primitives: [seg(0, 1, 1, 1)] }, 'Add b');
    h.undo();
    const id = ulid();
    const doc = h.adopt({ id, title: 'Sketch (copy)' });
    expect(doc).toBe(h.doc);
    expect(doc).toMatchObject({ id, title: 'Sketch (copy)' });
    expect([h.undoLabel, h.redoLabel]).toEqual(['Add a', 'Add b']);
    h.redo();
    h.undo();
    h.undo();
    expect(h.doc).toMatchObject({ id, title: 'Sketch (copy)' });
    expect(h.doc.sketch.primitives).toEqual([]);
    expect(h.adopt({ title: 'Other' }).id).toBe(id);
  });
});
