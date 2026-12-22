/**
 * Sheet-level frame and scale (plan §6.1, ADR-001).
 *
 * - **Origin.** The world frame is the user's coordinate frame: "Set origin" moves every piece
 *   of content rigidly so the chosen point becomes (0, 0). Positions and coordinates then read
 *   from that origin. The view follows, so nothing moves on screen. Axes stay aligned with the
 *   screen (the view has no rotation).
 * - **Scale dimension.** Setting the scale also pins a distance dimension on the reference.
 *   Editing that dimension's length recalibrates the whole sheet. It is recognised by
 *   geometry — the distance whose ends are the current calibration reference's ends — so no
 *   extra fields are stored.
 */

import type { Measurement, PointRef, Primitive, ProjectDocument, Stroke } from '@mechsketch/schema';
import { SAMPLE_STRIDE } from '@mechsketch/sketch';
import { calibrationReference } from './calibration.ts';
import type { Command } from './commands.ts';
import type { Point } from './coords.ts';
import { ulid } from './ids.ts';
import { resolvePoint } from './measure.ts';

function shiftPrimitive(p: Primitive, dx: number, dy: number): Primitive {
  const f = (q: { x: number; y: number }) => ({ x: q.x + dx, y: q.y + dy });
  switch (p.kind) {
    case 'point':
      return { ...p, at: f(p.at) };
    case 'segment':
      return { ...p, start: f(p.start), end: f(p.end) };
    case 'circle':
    case 'arc':
      return { ...p, center: f(p.center) };
    case 'polyline':
      return { ...p, points: p.points.map(f) as typeof p.points };
  }
}

function shiftStroke(s: Stroke, dx: number, dy: number): Stroke {
  const samples = s.samples.slice();
  for (let i = 0; i + 1 < samples.length; i += SAMPLE_STRIDE) {
    samples[i] = samples[i]! + dx;
    samples[i + 1] = samples[i + 1]! + dy;
  }
  return { ...s, samples };
}

function shiftRef(r: PointRef, dx: number, dy: number): PointRef {
  return r.kind === 'world' ? { ...r, x: r.x + dx, y: r.y + dy } : r;
}

function shiftMeasurement(m: Measurement, dx: number, dy: number): Measurement {
  const f = (r: PointRef) => shiftRef(r, dx, dy);
  switch (m.kind) {
    case 'distance':
      return {
        ...m,
        from: f(m.from),
        ...(m.to.kind === 'segment' ? {} : { to: f(m.to as PointRef) }),
      } as Measurement;
    case 'delta':
      return { ...m, from: f(m.from), to: f(m.to) };
    case 'position':
      return { ...m, point: f(m.point) };
    case 'angle':
      return m.between.kind === 'points'
        ? {
            ...m,
            between: {
              ...m.between,
              armA: f(m.between.armA),
              vertex: f(m.between.vertex),
              armB: f(m.between.armB),
            },
          }
        : m;
    case 'clearance':
      return m;
  }
}

/**
 * Move all content so world point `p` becomes the origin. Owned geometry and reference points
 * live in part frames, so moving every part's pose (ground included) moves them too.
 */
export function setOriginCommand(doc: ProjectDocument, p: Point): Command | null {
  const dx = -p.x;
  const dy = -p.y;
  if (dx === 0 && dy === 0) return null;
  return {
    type: 'replaceParts',
    parts: {
      sketch: {
        ...doc.sketch,
        strokes: doc.sketch.strokes.map((s) => (s.ownerBodyId ? s : shiftStroke(s, dx, dy))),
        primitives: doc.sketch.primitives.map((q) => (q.ownerBodyId ? q : shiftPrimitive(q, dx, dy))),
      },
      model: {
        ...doc.model,
        bodies: doc.model.bodies.map((b) => ({
          ...b,
          pose: { ...b.pose, x: b.pose.x + dx, y: b.pose.y + dy },
        })) as typeof doc.model.bodies,
      },
      measurements: doc.measurements.map((m) => shiftMeasurement(m, dx, dy)),
      underlays: doc.underlays.map((u) => ({
        ...u,
        transform: { ...u.transform, x: u.transform.x + dx, y: u.transform.y + dy },
      })),
      // Notes on a part move with it; loose ones are in the world.
      ...(doc.annotations
        ? {
            annotations: doc.annotations.map((a) =>
              a.ownerBodyId ? a : { ...a, at: { x: a.at.x + dx, y: a.at.y + dy } },
            ),
          }
        : {}),
    },
    viewHint: { origin: { x: 0, y: 0 }, factor: 1, offset: { x: dx, y: dy } },
  };
}

const close = (a: Point, b: Point, tol: number) => Math.hypot(a.x - b.x, a.y - b.y) <= tol;

/** The scale dimension: the distance whose ends are the calibration reference's ends. */
export function findScaleDimension(doc: ProjectDocument): Measurement | null {
  const id = doc.scale.calibration?.referenceIds[0];
  return id ? dimensionOnReference(doc, id) : null;
}

/** A distance dimension whose ends are a (potential) reference's ends, if one exists. */
export function dimensionOnReference(doc: ProjectDocument, referenceId: string): Measurement | null {
  const ref = calibrationReference(doc, referenceId);
  if (!ref) return null;
  const tol = 1e-9 * Math.max(ref.length, 1e-6);
  for (const m of doc.measurements) {
    if (m.kind !== 'distance' || m.to.kind === 'segment') continue;
    const a = resolvePoint(doc, m.from);
    const b = resolvePoint(doc, m.to as PointRef);
    if (!a || !b) continue;
    if (
      (close(a, ref.origin, tol) && close(b, ref.end, tol)) ||
      (close(a, ref.end, tol) && close(b, ref.origin, tol))
    )
      return m;
  }
  return null;
}

/** A new dimension on a calibration reference (segment ends, or a stroke's chord ends). */
export function scaleDimensionFor(doc: ProjectDocument, referenceId: string): Measurement | null {
  const ref = calibrationReference(doc, referenceId);
  if (!ref) return null;
  const seg = ref.kind === 'segment';
  return {
    kind: 'distance',
    id: ulid(),
    name: 'Scale',
    from: seg
      ? { kind: 'primitivePoint', primitiveId: referenceId, role: 'start' }
      : { kind: 'world', x: ref.origin.x, y: ref.origin.y },
    to: seg
      ? { kind: 'primitivePoint', primitiveId: referenceId, role: 'end' }
      : { kind: 'world', x: ref.end.x, y: ref.end.y },
  };
}
