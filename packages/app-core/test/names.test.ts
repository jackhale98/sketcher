import { describe, expect, it } from 'vitest';
import type { Measurement, ProjectDocument } from '@mechsketch/schema';
import { deletionClosure, duplicatePartCommand, makePartCommand } from '../src/bodies.ts';
import { applyCommand } from '../src/commands.ts';
import { ulid } from '../src/ids.ts';
import { addLayerCommand, deleteLayerCommand } from '../src/layers.ts';
import { defaultMeasurementName } from '../src/measure.ts';
import { clampName, freeName } from '../src/names.ts';
import { createSweepCommand } from '../src/study.ts';
import { docWith, expectValid, seg } from './helpers.ts';

describe('clampName', () => {
  it('leaves short names alone and cuts long ones to the limit', () => {
    expect(clampName('Arm')).toBe('Arm');
    expect(clampName('x'.repeat(130))).toHaveLength(100);
    expect(clampName(`${'x'.repeat(99)} y`)).toBe('x'.repeat(99));
  });

  it('keeps the suffix whole and shortens the name in front of it', () => {
    expect(clampName('Arm', 100, ' copy')).toBe('Arm copy');
    const t = clampName('t'.repeat(200), 200, ' (copy)');
    expect(t).toBe(`${'t'.repeat(193)} (copy)`);
  });

  it('counts characters as the format does and never splits one', () => {
    const t = clampName('⚙️😀'.repeat(60), 100);
    expect([...t]).toHaveLength(100);
    expect(clampName('😀'.repeat(101))).toBe('😀'.repeat(100));
  });
});

describe('freeName', () => {
  it('takes the first number not in use', () => {
    const make = (n: number) => `Part ${n}`;
    expect(freeName([], 1, make)).toBe('Part 1');
    expect(freeName(['Part 2', 'Part 3'], 3, make)).toBe('Part 4');
  });
});

describe('names the app gives', () => {
  const lines = (n: number) => Array.from({ length: n }, (_, i) => seg(i * 0.1, 0, i * 0.1 + 0.05, 0));
  const names = (d: ProjectDocument) => d.model.bodies.map((b) => b.name);

  it('are never one that is in use, also after a delete', () => {
    const prims = lines(4);
    let d = docWith([], prims);
    const make = (i: number) => {
      const P = makePartCommand(d, [prims[i]!.id])!;
      d = applyCommand(d, P.command).doc;
      return P.bodyId;
    };
    const first = make(0);
    make(1);
    make(2);
    d = applyCommand(d, { type: 'remove', ids: [...deletionClosure(d, [first])] }).doc;
    const last = make(3);
    expect(new Set(names(d)).size).toBe(4);

    const m = (): Measurement => ({
      kind: 'position',
      id: ulid(),
      name: defaultMeasurementName(d, 'position'),
      point: { kind: 'world', x: 0, y: 0 },
    });
    const points = [m()];
    for (let i = 0; i < 2; i++) {
      d = applyCommand(d, { type: 'add', measurements: [points.at(-1)!] }).doc;
      points.push(m());
    }
    d = applyCommand(d, { type: 'remove', ids: [points[0]!.id] }).doc;
    d = applyCommand(d, { type: 'add', measurements: [m()] }).doc;
    expect(new Set(d.measurements.map((x) => x.name)).size).toBe(2);

    const sweep = () => {
      const s = createSweepCommand(d, { bodyId: last, kind: 'slide', from: 0, to: 0.1, steps: 4 });
      d = applyCommand(d, s.command).doc;
      return s.studyId;
    };
    const s1 = sweep();
    sweep();
    d = applyCommand(d, { type: 'remove', ids: [...deletionClosure(d, [s1])] }).doc;
    sweep();
    expect(new Set(d.studies.map((s) => s.name)).size).toBe(2);

    const layer = () => {
      const l = addLayerCommand(d);
      d = applyCommand(d, l.command).doc;
      return l.id;
    };
    const l2 = layer();
    layer();
    d = applyCommand(d, deleteLayerCommand(d, l2)!).doc;
    layer();
    expect(new Set(d.layers!.map((l) => l.name)).size).toBe(3);
    expectValid(d);
  });

  it('fit the format when a part’s own name is as long as it can be', () => {
    const line = seg(0, 0, 0.05, 0);
    let d = docWith([], [line]);
    const P = makePartCommand(d, [line.id], 'x'.repeat(100))!;
    d = applyCommand(d, P.command).doc;
    for (let i = 0; i < 3; i++)
      d = applyCommand(d, duplicatePartCommand(d, P.bodyId, { x: 0.1, y: 0 })!.command).doc;
    for (const kind of ['slide', 'rotate'] as const)
      d = applyCommand(
        d,
        createSweepCommand(d, { bodyId: P.bodyId, kind, from: 0, to: 0.1, steps: 4 }).command,
      ).doc;
    expectValid(d);
    expect(names(d).slice(2)).toEqual([
      `${'x'.repeat(95)} copy`,
      `${'x'.repeat(93)} copy 2`,
      `${'x'.repeat(93)} copy 3`,
    ]);
    expect(d.studies.map((s) => s.name.slice(-10))).toEqual([' slide 1'.padStart(10, 'x'), 'rotation 2']);
  });

  it('a slide in a direction that is not a number is refused', () => {
    const line = seg(0, 0, 0.05, 0);
    let d = docWith([], [line]);
    const P = makePartCommand(d, [line.id])!;
    d = applyCommand(d, P.command).doc;
    const spec = { bodyId: P.bodyId, kind: 'slide' as const, from: 0, to: 0.1, steps: 4 };
    expect(() => createSweepCommand(d, { ...spec, axisAngle: Number.NaN })).toThrow(/direction/);
  });
});
