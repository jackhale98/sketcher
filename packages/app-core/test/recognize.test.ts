import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { ProjectDocument } from '@mechsketch/schema';
import { applyCommand } from '../src/commands.ts';
import { dist } from '../src/geometry.ts';
import { acceptCommand, recognize, type Member, type Suggestion } from '../src/recognize.ts';
import { expectValid } from './helpers.ts';

/**
 * Recognition against the sketch fixtures (ADR-015, fixtures/sketches/). Scores precision and
 * recall for parts, joints and shapes; the totals may not fall below BASELINE (raise it when the
 * recogniser improves; lowering it needs the owner). See docs/testing/recognition.md.
 */
const BASELINE = {
  parts: { precision: 0.92, recall: 0.95 },
  joints: { precision: 0.96, recall: 1 },
  shapes: { precision: 1, recall: 1 },
  drives: { precision: 1, recall: 1 },
};

interface Fixture {
  name: string;
  expect: {
    parts: { strokes: string[]; existing?: boolean }[];
    joints: { kind: string; at: [number, number]; strokes: [string, string] }[];
    shapes: { stroke: string; kind: string }[];
    ground: string[];
    drives?: { kind: 'gear' | 'belt' | 'crossed'; wheels: [string, string] }[];
  };
  document: ProjectDocument;
}

const DIR = new URL('../../../fixtures/sketches/', import.meta.url);
const fixtures: Fixture[] = readdirSync(DIR)
  .filter((f) => f.endsWith('.json'))
  .sort()
  .map((f) => JSON.parse(readFileSync(new URL(f, DIR), 'utf8')));

/** Joint locations count as found within this distance (m). */
const AT = 0.004;

interface Score {
  tp: number;
  fp: number;
  fn: number;
}
const zero = (): Score => ({ tp: 0, fp: 0, fn: 0 });
const add = (a: Score, b: Score) => ({ tp: a.tp + b.tp, fp: a.fp + b.fp, fn: a.fn + b.fn });
const pr = (s: Score) => ({
  precision: s.tp + s.fp ? s.tp / (s.tp + s.fp) : 1,
  recall: s.tp + s.fn ? s.tp / (s.tp + s.fn) : 1,
});

function score(fx: Fixture, sugs: Suggestion[]) {
  const doc = fx.document;
  const parts = sugs.filter((s) => s.kind === 'part');
  const pins = sugs.filter((s) => s.kind === 'pin');
  const shapes = sugs.filter((s) => s.kind === 'shape');
  const same = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));

  // Parts: exact stroke sets, new parts only.
  const want = fx.expect.parts.filter((p) => !p.existing).map((p) => p.strokes);
  const got = parts.map((p) => (p.kind === 'part' ? p.itemIds : []));
  const p: Score = zero();
  for (const g of got) want.some((w) => same(w, g)) ? p.tp++ : p.fp++;
  p.fn = want.filter((w) => !got.some((g) => same(w, g))).length;

  // Joints: each pin becomes pairwise joints (every member to the first, as accepting does).
  // A member stands for the strokes of the part it becomes; the ground for "ground".
  const strokesOf = (m: Member): string[] =>
    m.kind === 'ground'
      ? ['ground']
      : m.kind === 'body'
        ? doc.sketch.strokes.filter((s) => s.ownerBodyId === m.id).map((s) => s.id)
        : ((
            parts.find((x) => x.kind === 'part' && x.itemIds.includes(m.id)) as
              { itemIds: string[] } | undefined
          )?.itemIds ?? [m.id]);
  const pairs = [
    ...pins.flatMap((s) =>
      s.kind === 'pin'
        ? s.members
            .slice(1)
            .map((m) => ({ kind: 'revolute', at: s.at, a: strokesOf(s.members[0]!), b: strokesOf(m) }))
        : [],
    ),
    // A slide: the slider's strokes on the guide's part (or the ground, for loose ground ink).
    ...sugs.flatMap((s) => {
      if (s.kind !== 'slide') return [];
      const owner = doc.sketch.strokes.find((x) => x.id === s.guide)?.ownerBodyId;
      return [
        {
          kind: 'prismatic',
          at: s.at,
          a: strokesOf({ kind: 'item', id: s.slider }),
          b: owner ? strokesOf({ kind: 'body', id: owner }) : ['ground'],
        },
      ];
    }),
  ];
  const j: Score = zero();
  const used = new Set<number>();
  for (const w of fx.expect.joints) {
    const k = pairs.findIndex(
      (q, i) =>
        !used.has(i) &&
        w.kind === q.kind &&
        dist(q.at, { x: w.at[0], y: w.at[1] }) < AT &&
        ((q.a.includes(w.strokes[0]) && q.b.includes(w.strokes[1])) ||
          (q.a.includes(w.strokes[1]) && q.b.includes(w.strokes[0]))),
    );
    if (k >= 0) {
      used.add(k);
      j.tp++;
    } else j.fn++;
  }
  j.fp = pairs.length - used.size;

  // Shapes: stroke and kind.
  const sh: Score = zero();
  for (const s of shapes)
    s.kind === 'shape' && fx.expect.shapes.some((w) => w.stroke === s.itemId && w.kind === s.shape)
      ? sh.tp++
      : sh.fp++;
  sh.fn = fx.expect.shapes.filter(
    (w) => !shapes.some((s) => s.kind === 'shape' && s.itemId === w.stroke),
  ).length;
  // Drives: gear or belt (open or crossed) between the right two wheels.
  const dr: Score = zero();
  const want2 = fx.expect.drives ?? [];
  const kindOf = (s: Suggestion) =>
    s.kind === 'gear' ? 'gear' : s.kind === 'belt' ? (s.crossed ? 'crossed' : 'belt') : '';
  const gotDrives = sugs.filter((s) => s.kind === 'gear' || s.kind === 'belt');
  for (const s of gotDrives) {
    const w = (s as { wheels: string[] }).wheels;
    want2.some((x) => x.kind === kindOf(s) && same(x.wheels, w)) ? dr.tp++ : dr.fp++;
  }
  dr.fn = want2.filter(
    (x) => !gotDrives.some((s) => x.kind === kindOf(s) && same(x.wheels, (s as { wheels: string[] }).wheels)),
  ).length;
  return { parts: p, joints: j, shapes: sh, drives: dr };
}

describe('recognition (ADR-015)', () => {
  it('the fixtures are valid documents', () => {
    expect(fixtures.length).toBeGreaterThanOrEqual(9);
    for (const f of fixtures) expectValid(f.document);
  });

  it('meets the recorded precision/recall baseline on the sketch fixtures', () => {
    let total = { parts: zero(), joints: zero(), shapes: zero(), drives: zero() };
    const rows: string[] = [];
    for (const fx of fixtures) {
      const s = score(fx, recognize(fx.document).suggestions);
      total = {
        parts: add(total.parts, s.parts),
        joints: add(total.joints, s.joints),
        shapes: add(total.shapes, s.shapes),
        drives: add(total.drives, s.drives),
      };
      const f = (x: Score) => `${x.tp}/${x.fp}/${x.fn}`;
      rows.push(`| ${fx.name} | ${f(s.parts)} | ${f(s.joints)} | ${f(s.shapes)} | ${f(s.drives)} |`);
    }
    const r = {
      parts: pr(total.parts),
      joints: pr(total.joints),
      shapes: pr(total.shapes),
      drives: pr(total.drives),
    };
    console.log(['| fixture | parts | joints | shapes | drives (tp/fp/fn) |', ...rows].join('\n'));
    console.log(JSON.stringify(r));
    for (const k of ['parts', 'joints', 'shapes', 'drives'] as const) {
      expect(r[k].precision).toBeGreaterThanOrEqual(BASELINE[k].precision);
      expect(r[k].recall).toBeGreaterThanOrEqual(BASELINE[k].recall);
    }
  });

  it('never edits the document; accepting everything leaves the ink as drawn; one undo per accept', () => {
    for (const fx of fixtures) {
      const before = structuredClone(fx.document);
      const { suggestions } = recognize(fx.document);
      expect(fx.document).toEqual(before);
      let d = fx.document;
      // Accept in the order a person would tap: parts and shapes, then pins.
      const order = [...suggestions].sort((a, b) => Number(a.kind === 'pin') - Number(b.kind === 'pin'));
      for (const s of order) {
        const live = recognize(d).suggestions.find((x) => x.id === s.id);
        if (!live) continue; // already covered by an earlier accept
        const { command } = acceptCommand(d, live, recognize(d).suggestions);
        const applied = applyCommand(d, command);
        // Undo puts back exactly what was there.
        expect({ ...applyCommand(applied.doc, applied.inverse).doc, modifiedAt: d.modifiedAt }).toEqual(d);
        d = applied.doc;
        expectValid(d);
      }
      // Ink untouched: every stroke's samples, width and colour as drawn (ownership may change).
      for (const s of before.sketch.strokes) {
        const now = d.sketch.strokes.find((x) => x.id === s.id)!;
        const pose = d.model.bodies.find((b) => b.id === now.ownerBodyId)?.pose ?? { x: 0, y: 0, theta: 0 };
        const c = Math.cos(pose.theta);
        const n = Math.sin(pose.theta);
        for (let i = 0; i < s.samples.length; i += 4) {
          const x = pose.x + c * now.samples[i]! - n * now.samples[i + 1]!;
          const y = pose.y + n * now.samples[i]! + c * now.samples[i + 1]!;
          expect(Math.abs(x - s.samples[i]!) + Math.abs(y - s.samples[i + 1]!)).toBeLessThan(1e-12);
          expect(now.samples[i + 2]).toBe(s.samples[i + 2]);
          expect(now.samples[i + 3]).toBe(s.samples[i + 3]);
        }
        expect(now.style).toEqual(s.style);
      }
      // After accepting everything there is nothing left to suggest but what was dismissed.
      expect(recognize(d).suggestions.filter((x) => x.kind !== 'shape')).toEqual([]);
    }
  });

  it('suggestions explain themselves', () => {
    for (const fx of fixtures)
      for (const s of recognize(fx.document).suggestions) expect(s.reason.length).toBeGreaterThan(5);
  });
});
