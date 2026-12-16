import { describe, expect, it } from 'vitest';
import type { ProjectDocument } from '@mechsketch/schema';
import { makePartCommand } from '../src/bodies.ts';
import { applyCommand, type Command } from '../src/commands.ts';
import { ulid } from '../src/ids.ts';
import { pinJointCommand } from '../src/joints.ts';
import { acceptCommand, mobility, recognize, type Suggestion } from '../src/recognize.ts';
import { docWith, expectValid, stroke } from './helpers.ts';

/** Owner-approved 2026-12-16: racks, cams and slides are suggested; locking joints are not. */

const mm = (v: number) => v / 1000;
const ring = (cx: number, cy: number, r: number, n = 48): [number, number][] =>
  Array.from({ length: n + 1 }, (_, k) => {
    const t = (2 * Math.PI * k) / n;
    const w = 0.15 * Math.sin(k * 1.7);
    return [mm(cx + (r + w) * Math.cos(t)), mm(cy + (r + w) * Math.sin(t))];
  });
const rod = (a: [number, number], b: [number, number], n = 20): [number, number][] =>
  Array.from({ length: n + 1 }, (_, k) => [
    mm(a[0] + ((b[0] - a[0]) * k) / n + 0.1 * Math.sin(k)),
    mm(a[1] + ((b[1] - a[1]) * k) / n + 0.1 * Math.cos(k * 1.3)),
  ]);
const kinds = (d: ProjectDocument) => d.model.joints.map((j) => j.kind).sort();
function accept(d: ProjectDocument, s: Suggestion): ProjectDocument {
  const { command } = acceptCommand(d, s, recognize(d).suggestions);
  const out = applyCommand(d, command).doc;
  expectValid(out);
  return out;
}

describe('more suggestions', () => {
  it('rack and pinion: a circle touching a line; accepting makes the parts, axle, slider and mesh', () => {
    const pinion = stroke(ring(0, 0, 20));
    const rack = stroke(rod([-60, -20], [60, -20]));
    const doc = docWith([pinion, rack]);
    const r = recognize(doc);
    const s = r.suggestions.find((x) => x.kind === 'rack');
    expect(s).toBeDefined();
    if (s?.kind !== 'rack') return;
    expect([s.wheel, s.rack]).toEqual([pinion.id, rack.id]);
    expect(r.suggestions.some((x) => x.kind === 'slide')).toBe(false); // the pinion is not a block
    expect(kinds(accept(doc, s))).toEqual(['prismatic', 'rackPinion', 'revolute']);
  });

  it('a hatched line is the ground, not a rack', () => {
    const pinion = stroke(ring(0, 0, 20));
    const ground = stroke(rod([-60, -20], [60, -20]));
    const hatch = [-40, -20, 0, 20, 40].map((x) => stroke(rod([x, -20], [x - 4, -25], 4)));
    const r = recognize(docWith([pinion, ground, ...hatch]));
    expect(r.suggestions.some((x) => x.kind === 'rack')).toBe(false);
  });

  it('cam: a follower end on the edge of a pinned closed shape; a free follower is guided', () => {
    // An egg-shaped cam on a part pinned at the origin; a rod standing on its top edge.
    const egg = stroke(
      Array.from({ length: 49 }, (_, k) => {
        const t = (2 * Math.PI * k) / 48;
        const r = 25 + 8 * Math.cos(t - Math.PI / 2);
        return [mm(r * Math.cos(t)), mm(r * Math.sin(t))] as [number, number];
      }),
    );
    const follower = stroke(rod([0, 33], [0, 70]));
    let doc = docWith([egg, follower]);
    const run = (c: Command) => (doc = applyCommand(doc, c).doc);
    const C = makePartCommand(doc, [egg.id])!;
    run(C.command);
    run(
      pinJointCommand(doc, { kind: 'revolute', a: doc.model.groundBodyId, b: C.bodyId, at: { x: 0, y: 0 } })
        .command,
    );
    const s = recognize(doc).suggestions.find((x) => x.kind === 'cam');
    expect(s).toBeDefined();
    if (s?.kind !== 'cam') return;
    expect(s.follower).toBe(follower.id);
    expect(s.guide).toBe(true);
    expect(s.tip.y).toBeCloseTo(0.033, 3);
    expect(mobility(doc, s, recognize(doc).suggestions)).toEqual({ before: 4, after: 1 });
    const after = accept(doc, s);
    expect(kinds(after)).toEqual(['pinOnPath', 'prismatic', 'revolute']);
    // Without the guide, on request.
    const bare = applyCommand(
      doc,
      acceptCommand(doc, s, recognize(doc).suggestions, { noGuide: true }).command,
    ).doc;
    expect(kinds(bare)).toEqual(['pinOnPath', 'revolute']);
    // Once made, the cam is not suggested again.
    expect(recognize(after).suggestions.some((x) => x.kind === 'cam')).toBe(false);
  });

  it('a pin that would lock a moving part is left out, and listed as locking', () => {
    // A crank pinned to the ground at one end; its other end rests on a hatched ground line.
    const crank = stroke(rod([0, 0], [40, 0]));
    const ground = stroke(rod([40, -30], [40, 30]));
    const hatch = [-20, 0, 20].map((y) => stroke(rod([40, y], [45, y - 4], 4)));
    let doc = docWith([crank, ground, ...hatch]);
    const P = makePartCommand(doc, [crank.id])!;
    doc = applyCommand(doc, P.command).doc;
    doc = applyCommand(
      doc,
      pinJointCommand(doc, { kind: 'revolute', a: doc.model.groundBodyId, b: P.bodyId, at: { x: 0, y: 0 } })
        .command,
    ).doc;
    const r = recognize(doc);
    const lock = r.locking.find((x) => x.kind === 'pin');
    expect(lock).toBeDefined();
    expect(r.suggestions.some((x) => x.id === lock!.id)).toBe(false);
    expect(mobility(doc, lock!, r.suggestions)).toEqual({ before: 1, after: -1 });
  });

  it('a rod lying along a ground line slides on it, and its ends are not pinned there', () => {
    const ground = stroke(rod([-80, 0], [80, 0]));
    const hatch = [-60, -20, 20, 60].map((x) => stroke(rod([x, 0], [x - 4, -5], 4)));
    const slider = stroke(rod([-20, 0], [20, 0]));
    const crank = stroke(rod([20, 0], [40, 30]));
    const r = recognize(docWith([ground, ...hatch, slider, crank]));
    const s = r.suggestions.find((x) => x.kind === 'slide');
    expect(s?.kind === 'slide' && s.slider === slider.id && s.guide === ground.id).toBe(true);
    const pinsToGround = r.suggestions.filter(
      (x) => x.kind === 'pin' && x.members.some((m) => m.kind === 'ground'),
    );
    expect(pinsToGround).toHaveLength(0);
    void ulid;
  });
});
