import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkChange, loadDocument, validateDocument, type ProjectDocument } from '../src/index.ts';

const example = (name: string) =>
  JSON.parse(
    readFileSync(join(import.meta.dirname, '..', 'examples', 'valid', name), 'utf8'),
  ) as ProjectDocument;

const id = (n: number) => `01HZZZZZZZZZZZZZZZZZZZ${String(n).padStart(4, '0')}`;
const base = (): ProjectDocument => ({
  schemaVersion: 1,
  id: id(1),
  title: 'Test',
  createdAt: '2026-12-01T00:00:00.000Z',
  modifiedAt: '2026-12-01T00:00:00.000Z',
  units: { length: 'mm', lengthPrecision: 1, angle: 'deg', anglePrecision: 1 },
  scale: { status: 'uncalibrated', nominalMetresPerCssPx: 0.00025 },
  sketch: {
    strokes: [
      {
        id: id(10),
        sampleLayout: 'x,y,t,p',
        samples: [0, 0, 0, -1, 1, 0, 8, -1],
        style: { color: '#1f1d1a', width: 0.0005 },
      },
    ],
    primitives: [
      { kind: 'segment', id: id(11), start: { x: 0, y: 0 }, end: { x: 1, y: 0 }, sourceStrokeIds: [id(10)] },
    ],
  },
  model: {
    groundBodyId: id(2),
    bodies: [
      {
        id: id(2),
        name: 'Ground',
        pose: { x: 0, y: 0, theta: 0 },
        referencePoints: [{ id: id(3), x: 0, y: 0 }],
      },
      {
        id: id(4),
        name: 'Arm',
        pose: { x: 0, y: 0, theta: 0 },
        referencePoints: [{ id: id(5), x: 0, y: 0 }],
      },
    ],
    joints: [
      {
        kind: 'prismatic',
        id: id(6),
        bodyA: id(2),
        bodyB: id(4),
        purpose: 'sweep',
        pointA: id(3),
        pointB: id(5),
        axisAngle: 0,
      },
    ],
    drivers: [
      {
        id: id(7),
        jointId: id(6),
        coordinate: 'displacement',
        law: { kind: 'linear', start: 0, end: 0.1 },
        purpose: 'sweep',
      },
    ],
  },
  measurements: [
    {
      kind: 'position',
      id: id(8),
      name: 'Tip',
      point: { kind: 'world', x: 0, y: 0 },
      target: { op: '<=', value: 1, tolerance: 0.1 },
    },
  ],
  studies: [
    {
      id: id(9),
      name: 'Arm slide 1',
      kind: 'sweep',
      driverIds: [id(7)],
      range: [0, 1],
      steps: 10,
      measurementIds: [id(8)],
      onInvalid: 'continue',
    },
  ],
  underlays: [
    {
      id: id(12),
      name: 'Photo',
      source: { kind: 'blob', blobId: id(13), mediaType: 'image/png' },
      imageSize: { width: 10, height: 10 },
      transform: { x: 0, y: 0, theta: 0, metresPerImagePx: 0.001 },
      opacity: 0.5,
      locked: false,
      hidden: false,
    },
  ],
});

type Any = Record<string, any>;

/** Break a good document, load it, and check the input was left as it was. */
function load(damage: (d: Any) => void) {
  const d = base();
  damage(d as Any);
  const before = structuredClone(d);
  expect(validateDocument(d).ok).toBe(false);
  const r = loadDocument(d);
  expect(d).toEqual(before);
  if (!r.ok) throw new Error(r.message);
  expect(validateDocument(r.document).ok).toBe(true);
  return r;
}

describe('repairing a damaged sketch on load', () => {
  it('leaves a sound document alone and reports nothing', () => {
    const d = base();
    const r = loadDocument(d);
    expect(r.ok && r.document).toBe(d);
    expect(r).not.toHaveProperty('repaired');
    expect(loadDocument(example('four-bar.json'))).not.toHaveProperty('repaired');
  });

  it('drops a deleted measurement from the motions that listed it', () => {
    const r = load((d) => (d.measurements = []));
    expect(r.document.studies[0]!.measurementIds).toEqual([]);
    expect(r.repaired).toEqual(['1 motion still listed deleted measurements; taken off the list.']);
  });

  it('unlinks shapes from erased ink, and keeps the links that still hold', () => {
    const r = load((d) => (d.sketch.primitives[0].sourceStrokeIds = [id(10), id(99)]));
    expect(r.document.sketch.primitives[0]!.sourceStrokeIds).toEqual([id(10)]);
    const gone = load((d) => (d.sketch.strokes = []));
    expect(gone.document.sketch.primitives[0]).not.toHaveProperty('sourceStrokeIds');
    expect(gone.repaired).toEqual(['1 shape was still linked to erased ink; the link was removed.']);
  });

  // NaN as kept by the browser's store; null as it comes out of a project file.
  it.each([Number.NaN, Infinity, null])('resets settings holding %s instead of a number', (bad) => {
    const r = load((d) => {
      d.underlays[0].transform.theta = bad;
      d.underlays[0].opacity = bad;
      d.measurements[0].target.value = bad;
    });
    expect(r.document.underlays[0]).toMatchObject({ opacity: 1, transform: { x: 0, theta: 0 } });
    expect(r.document.measurements[0]).not.toHaveProperty('target');
    expect(r.repaired).toHaveLength(3);
    const tol = load((d) => (d.measurements[0].target.tolerance = bad));
    expect(tol.document.measurements[0]!.target).toEqual({ op: '<=', value: 1 });
  });

  it.each([Number.NaN, null])('drops a sweep set up with %s, its joint and drive, not the part', (bad) => {
    for (const damage of [
      (d: Any) => (d.model.joints[0].axisAngle = bad),
      (d: Any) => (d.model.drivers[0].law.end = bad),
      (d: Any) => (d.studies[0].range = [0, bad]),
    ]) {
      const r = load(damage);
      expect(r.document.model.joints).toEqual([]);
      expect(r.document.model.drivers).toEqual([]);
      expect(r.document.studies).toEqual([]);
      expect(r.document.model.bodies).toHaveLength(2);
      expect(r.repaired).toEqual([
        'The motion “Arm slide 1” was set up with a value that was not a number; removed.',
      ]);
    }
  });

  it('cuts over-long names and arcs past a full turn, and drops unreadable limits and views', () => {
    const r = load((d) => {
      d.title = 'x'.repeat(207);
      d.model.bodies[1].name = `${'y'.repeat(99)} copy`;
      d.studies[0].name = 'z'.repeat(120);
      d.sketch.primitives.push({
        kind: 'arc',
        id: id(20),
        center: { x: 0, y: 0 },
        radius: 1,
        startAngle: 0,
        sweepAngle: -6.3355,
      });
      d.model.joints[0].limits = { min: Number.NaN };
      d.view = { center: { x: Number.NaN, y: 0 }, zoom: 1 };
    });
    expect(r.document.title).toHaveLength(200);
    expect(r.document.model.bodies[1]!.name).toBe('y'.repeat(99));
    expect(r.document.sketch.primitives[1]).toMatchObject({ sweepAngle: -2 * Math.PI });
    expect(r.document.model.joints[0]).not.toHaveProperty('limits');
    expect(r.document).not.toHaveProperty('view');
    expect(r.repaired).toHaveLength(6);
  });

  it('does not guess: drawn coordinates that are lost, or a missing part, still fail', () => {
    for (const damage of [
      (d: Any) => (d.sketch.strokes[0].samples[0] = null),
      (d: Any) => (d.sketch.primitives[0].start.x = Number.NaN),
      (d: Any) => (d.model.joints[0].bodyB = id(98)),
      (d: Any) => delete d.model,
      (d: Any) => (d.studies = 'none'),
    ]) {
      const d = base();
      damage(d as Any);
      expect(loadDocument(d)).toMatchObject({ ok: false, reason: 'invalid' });
    }
  });
});

describe('checkChange', () => {
  it('passes a sound edit and finds what an edit breaks', () => {
    const d = base();
    expect(checkChange(d, d)).toBeNull();
    expect(checkChange(d, { ...d, title: 'New' })).toBeNull();
    expect(checkChange(d, { ...d, title: 'x'.repeat(201) })).toMatchObject({
      keyword: 'maxLength',
      limit: 200,
    });
    expect(checkChange(d, { ...d, measurements: [] })).toMatchObject({
      path: '/studies/0/measurementIds/0',
    });
    const p = { ...d.sketch.primitives[0]!, start: { x: Number.NaN, y: 0 } } as never;
    expect(checkChange(d, { ...d, sketch: { ...d.sketch, primitives: [p] } })).toMatchObject({
      keyword: 'type',
    });
  });

  it('does not blame an edit for what was broken before it', () => {
    const d = { ...base(), measurements: [] };
    expect(checkChange(d, { ...d, title: 'New' })).toBeNull();
    expect(checkChange(d, { ...d, sketch: { ...d.sketch, strokes: [] } })).not.toBeNull();
  });
});

describe('checkIntegrity', () => {
  it('names both places of a duplicate id', () => {
    const d = base();
    d.measurements[0]!.id = id(10);
    d.studies[0]!.measurementIds = [id(10)];
    expect(validateDocument(d).integrityErrors).toEqual([
      { path: '/measurements/0', message: `duplicate id ${id(10)} (also at /sketch/strokes/0)` },
    ]);
  });
});
