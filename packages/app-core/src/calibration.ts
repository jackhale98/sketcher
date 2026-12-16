/**
 * Scale calibration (plan §6.1, ADR-001). The user marks a reference (a segment, or a freehand
 * stroke's chord) and types its real length. All sketch content is scaled uniformly by
 * k = realLength / currentLength about the reference's start point, and the document's nominal
 * metres-per-pixel is scaled by the same k, so the drawing keeps its size on screen and new
 * input continues at the calibrated scale. Typed dimensions are preserved: a segment with a typed
 * length keeps that length (its start moves with the scale, its direction is kept).
 */

import type {
  Body,
  Joint,
  Measurement,
  PointRef,
  Primitive,
  ProjectDocument,
  Stroke,
} from '@mechsketch/schema';
import { SAMPLE_STRIDE, strokeChord } from '@mechsketch/sketch';
import type { DocumentParts, ViewHint } from './commands.ts';
import type { Point } from './coords.ts';
import { bodyPointToWorld } from './coords.ts';
import { bodyById, worldEntity, worldToLocal } from './bodies.ts';
import { dist, scaleAbout } from './geometry.ts';

export class CalibrationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CalibrationError';
  }
}

export interface Reference {
  id: string;
  kind: 'segment' | 'stroke';
  length: number;
  origin: Point;
  end: Point;
}

/** The measurable length of a calibration reference, or null if the entity cannot be one. */
export function calibrationReference(doc: ProjectDocument, id: string): Reference | null {
  const p = doc.sketch.primitives.find((x) => x.id === id);
  if (p?.kind === 'segment')
    return { id, kind: 'segment', length: dist(p.start, p.end), origin: p.start, end: p.end };
  const s = doc.sketch.strokes.find((x) => x.id === id);
  if (s) {
    const c = strokeChord(s);
    if (c && dist(c.start, c.end) > 0)
      return { id, kind: 'stroke', length: dist(c.start, c.end), origin: c.start, end: c.end };
  }
  return null;
}

function scaleStroke(s: Stroke, o: Point, k: number): Stroke {
  const samples = s.samples.slice();
  for (let i = 0; i + 1 < samples.length; i += SAMPLE_STRIDE) {
    samples[i] = o.x + (samples[i]! - o.x) * k;
    samples[i + 1] = o.y + (samples[i + 1]! - o.y) * k;
  }
  return { ...s, samples, style: { ...s.style, width: s.style.width * k } };
}

function scalePrimitive(p: Primitive, o: Point, k: number, ref: Reference, realLength: number): Primitive {
  const sp = (q: Point) => scaleAbout(q, o, k);
  switch (p.kind) {
    case 'point':
      return { ...p, at: sp(p.at) };
    case 'segment': {
      const start = sp(p.start);
      // The reference itself becomes exactly the real length; a typed length on it is updated to match.
      if (p.id === ref.id)
        return {
          ...p,
          start,
          end: sp(p.end),
          ...(p.typedLength !== undefined ? { typedLength: realLength } : {}),
        };
      if (p.typedLength === undefined) return { ...p, start, end: sp(p.end) };
      const len = dist(p.start, p.end);
      const ux = len > 0 ? (p.end.x - p.start.x) / len : 1;
      const uy = len > 0 ? (p.end.y - p.start.y) / len : 0;
      return { ...p, start, end: { x: start.x + ux * p.typedLength, y: start.y + uy * p.typedLength } };
    }
    case 'circle':
      return { ...p, center: sp(p.center), radius: p.radius * k };
    case 'arc':
      return { ...p, center: sp(p.center), radius: p.radius * k };
    case 'polyline':
      return { ...p, points: p.points.map(sp) as typeof p.points };
  }
}

function scaleRef(r: PointRef, o: Point, k: number): PointRef {
  return r.kind === 'world' ? { ...r, ...scaleAbout(r, o, k) } : r;
}

function scaleMeasurement(m: Measurement, o: Point, k: number): Measurement {
  switch (m.kind) {
    case 'distance':
      return {
        ...m,
        from: scaleRef(m.from, o, k),
        to: m.to.kind === 'segment' ? m.to : scaleRef(m.to, o, k),
      };
    case 'delta':
      return { ...m, from: scaleRef(m.from, o, k), to: scaleRef(m.to, o, k) };
    case 'position':
      return { ...m, point: scaleRef(m.point, o, k) };
    case 'angle':
      return m.between.kind === 'points'
        ? {
            ...m,
            between: {
              ...m.between,
              vertex: scaleRef(m.between.vertex, o, k),
              armA: scaleRef(m.between.armA, o, k),
              armB: scaleRef(m.between.armB, o, k),
            },
          }
        : m;
    case 'clearance':
      return m;
  }
}

function scaleBody(b: Body, o: Point, k: number, isGround: boolean): Body {
  if (isGround) {
    // Ground stays where it is; its reference points move with the content.
    return {
      ...b,
      referencePoints: b.referencePoints.map((rp) => {
        const w = scaleAbout(bodyPointToWorld(b.pose, rp.x, rp.y), o, k);
        return { ...rp, ...worldToLocal(b.pose, w) };
      }),
    };
  }
  const pos = scaleAbout(b.pose, o, k);
  return {
    ...b,
    pose: { ...b.pose, x: pos.x, y: pos.y },
    referencePoints: b.referencePoints.map((rp) => ({ ...rp, x: rp.x * k, y: rp.y * k })),
  };
}

function scaleJoint(j: Joint, o: Point, k: number, ground: Body): Joint {
  switch (j.kind) {
    case 'rope':
      // Stops on parts scale with the part's frame; stops on the ground move with the content.
      return {
        ...j,
        length: j.length * k,
        stops: j.stops.map((st) => ({
          ...st,
          radius: st.radius * k,
          center:
            st.body === ground.id
              ? worldToLocal(
                  ground.pose,
                  scaleAbout(bodyPointToWorld(ground.pose, st.center.x, st.center.y), o, k),
                )
              : { x: st.center.x * k, y: st.center.y * k },
        })) as typeof j.stops,
      };
    case 'gear':
    case 'belt':
      return { ...j, radiusA: j.radiusA * k, radiusB: j.radiusB * k };
    case 'rackPinion':
      // The rack's reference point is in the ground frame; it moves with the content.
      return {
        ...j,
        radius: j.radius * k,
        originB0: worldToLocal(
          ground.pose,
          scaleAbout(bodyPointToWorld(ground.pose, j.originB0.x, j.originB0.y), o, k),
        ),
      };
    case 'prismatic':
    case 'pinInSlot':
    case 'pinOnPath':
      return j.limits
        ? {
            ...j,
            limits: {
              ...(j.limits.min !== undefined ? { min: j.limits.min * k } : {}),
              ...(j.limits.max !== undefined ? { max: j.limits.max * k } : {}),
            },
          }
        : j;
    default:
      return j;
  }
}

/** Compute the parts a calibration replaces. Throws CalibrationError for an unusable reference. */
export function calibrationParts(
  doc: ProjectDocument,
  referenceId: string,
  realLength: number,
  appliedAt: string,
): { parts: DocumentParts; viewHint: ViewHint } {
  if (!(Number.isFinite(realLength) && realLength > 0))
    throw new CalibrationError('The real length must be a positive number.');
  const ref = calibrationReference(doc, referenceId);
  if (!ref) throw new CalibrationError('Pick a line or a stroke with two distinct ends as the reference.');
  const k = realLength / ref.length;
  if (!Number.isFinite(k) || k <= 0)
    throw new CalibrationError('The reference is too short to calibrate from.');
  const o = ref.origin;
  const local = { x: 0, y: 0 };
  // Loose geometry scales about o; owned geometry scales about its part's origin (the part's
  // position scales about o), which is the same similarity transform in world terms.
  const about = (owner: string | undefined) => (owner ? local : o);
  return {
    parts: {
      sketch: {
        strokes: doc.sketch.strokes.map((s) => scaleStroke(s, about(s.ownerBodyId), k)),
        primitives: doc.sketch.primitives.map((p) =>
          scalePrimitive(p, about(p.ownerBodyId), k, ref, realLength),
        ),
      },
      model: {
        ...doc.model,
        bodies: doc.model.bodies.map((b) =>
          scaleBody(b, o, k, b.id === doc.model.groundBodyId),
        ) as typeof doc.model.bodies,
        joints: doc.model.joints.map((j) => scaleJoint(j, o, k, bodyById(doc, doc.model.groundBodyId)!)),
        drivers: doc.model.drivers.map((d) =>
          d.coordinate === 'displacement' && d.law.kind === 'linear'
            ? { ...d, law: { ...d.law, start: d.law.start * k, end: d.law.end * k } }
            : d,
        ),
      },
      measurements: doc.measurements.map((m) => scaleMeasurement(m, o, k)),
      ...(doc.annotations
        ? {
            annotations: doc.annotations.map((a) => ({
              ...a,
              at: scaleAbout(a.at, a.ownerBodyId ? local : o, k),
            })),
          }
        : {}),
      underlays: doc.underlays.map((u) => {
        if (u.calibrated) return u;
        const p = scaleAbout(u.transform, o, k);
        return {
          ...u,
          transform: { ...u.transform, x: p.x, y: p.y, metresPerImagePx: u.transform.metresPerImagePx * k },
        };
      }),
      scale: {
        status: 'calibrated',
        nominalMetresPerCssPx: doc.scale.nominalMetresPerCssPx * k,
        calibration: { referenceIds: [referenceId], realLength, appliedAt },
      },
    },
    viewHint: { origin: o, factor: k },
  };
}
