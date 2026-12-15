import type { Measurement, Primitive, ProjectDocument, Stroke } from '@mechsketch/schema';
import { validateDocument, describeValidation } from '@mechsketch/schema';
import { expect } from 'vitest';
import { makePartCommand, partPivot } from '../src/bodies.ts';
import { applyCommand, type Command } from '../src/commands.ts';
import type { ViewTransform } from '../src/coords.ts';
import { createDocument } from '../src/document.ts';
import { ulid } from '../src/ids.ts';
import type { PointerSample } from '../src/input.ts';
import { DEFAULT_SNAP, type SnapSettings } from '../src/snapping.ts';
import { SceneIndex } from '../src/spatial.ts';
import { createSweepCommand, evaluateStudy } from '../src/study.ts';
import type { CalibrationRequest, ToolContext, WorldSample } from '../src/tools.ts';

export const T0 = new Date('2026-12-14T12:00:00.000Z');

export function seg(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  extra: Partial<Primitive> = {},
): Primitive {
  return {
    kind: 'segment',
    id: ulid(),
    start: { x: x1, y: y1 },
    end: { x: x2, y: y2 },
    ...extra,
  } as Primitive;
}

export function stroke(points: [number, number][], width = 0.0005): Stroke {
  return {
    id: ulid(),
    sampleLayout: 'x,y,t,p',
    samples: points.flatMap(([x, y], i) => [x, y, i * 8, -1]),
    style: { color: '#1f1d1a', width },
  };
}

export function expectValid(doc: ProjectDocument): void {
  const r = validateDocument(doc);
  expect(r.ok, describeValidation(r)).toBe(true);
}

export function docWith(strokes: Stroke[] = [], primitives: Primitive[] = []): ProjectDocument {
  const d = createDocument({ now: T0 });
  return applyCommand(d, { type: 'add', strokes, primitives }, T0).doc;
}

/** A 1000×800 CSS px view at zoom 1 with 0.25 mm per px, centred on the origin. */
export const VIEW: ViewTransform = {
  centerX: 0,
  centerY: 0,
  zoom: 1,
  metresPerCssPx: 0.00025,
  width: 1000,
  height: 800,
};

export interface FakeCtx extends ToolContext {
  commits: { cmd: Command; label: string }[];
  calibrations: CalibrationRequest[];
  selected: string[];
  pivots: Map<string, { x: number; y: number }>;
}

export function fakeCtx(doc: ProjectDocument, snap: SnapSettings = DEFAULT_SNAP): FakeCtx {
  const index = new SceneIndex();
  index.sync(doc);
  const ctx: FakeCtx = {
    doc,
    index,
    view: VIEW,
    snap,
    selection: new Set(),
    inkWidthPx: 2,
    inkColor: '#1f1d1a',
    commits: [],
    calibrations: [],
    selected: [],
    commit(cmd, label) {
      ctx.commits.push({ cmd, label });
      ctx.doc = applyCommand(ctx.doc, cmd).doc;
      ctx.index.sync(ctx.doc);
    },
    select(ids) {
      ctx.selected = ids;
      ctx.selection = new Set(ids);
    },
    requestCalibration(r) {
      ctx.calibrations.push(r);
    },
    pivots: new Map(),
    pivotFor(id) {
      return ctx.pivots.get(id) ?? partPivot(ctx.doc, id);
    },
    setPivot(id, p) {
      ctx.pivots.set(id, p);
    },
  };
  return ctx;
}

let pid = 1;
/** A pointer sample at world (wx, wy) using VIEW for the screen position. */
export function at(wx: number, wy: number, o: Partial<PointerSample> = {}): WorldSample {
  return {
    id: pid,
    kind: 'mouse',
    x: 500 + wx / 0.00025,
    y: 400 - wy / 0.00025,
    t: 0,
    pressure: 0.5,
    button: 0,
    ...o,
    wx,
    wy,
  };
}
export function nextPointer(): void {
  pid++;
}

/**
 * A circle part (the pin) slid 10 mm up past a fixed bar in 10 steps, with a clearance and a
 * position measurement (the circle's centre), evaluated.
 */
export function sweepFixture() {
  const bar = seg(-0.05, 0.02, 0.05, 0.02);
  const c = { kind: 'circle' as const, id: ulid(), center: { x: 0, y: 0 }, radius: 0.005 };
  let d = docWith([], [bar, c]);
  d = { ...d, title: 'Pin, "test", bar' };
  d = applyCommand(d, makePartCommand(d, [bar.id], 'Bar')!.command).doc;
  const Q = makePartCommand(d, [c.id], 'Pin')!;
  d = applyCommand(d, Q.command).doc;
  const m: Measurement = {
    kind: 'clearance',
    id: ulid(),
    name: 'Pin to bar',
    bodyA: Q.bodyId,
    bodyB: d.model.bodies.find((b) => b.name === 'Bar')!.id,
    strokeTolerance: 1e-4,
  };
  const p: Measurement = {
    kind: 'position',
    id: ulid(),
    name: 'Centre',
    point: { kind: 'primitivePoint', primitiveId: c.id, role: 'center' },
  };
  d = applyCommand(d, { type: 'add', measurements: [m, p] }).doc;
  const { command, studyId } = createSweepCommand(d, {
    bodyId: Q.bodyId,
    kind: 'slide',
    axisAngle: Math.PI / 2,
    from: 0,
    to: 0.01,
    steps: 10,
  });
  d = applyCommand(d, command).doc;
  return { d, study: d.studies.find((s) => s.id === studyId)!, r: evaluateStudy(d, studyId), m, p };
}
