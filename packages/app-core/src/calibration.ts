/**
 * Scale calibration (plan §6.1, ADR-001). The user marks a reference (a segment, or a freehand
 * stroke's chord) and types its real length. All sketch content is scaled uniformly by
 * k = realLength / currentLength about the reference's start point, and the document's nominal
 * metres-per-pixel is scaled by the same k, so the drawing keeps its size on screen and new
 * input continues at the calibrated scale. Typed dimensions are preserved: a segment with a typed
 * length keeps that length (its start moves with the scale, its direction is kept). What is
 * attached to such a segment goes with it: reference points on it (pins, slot ends), and the
 * pieces after it in a path a joint follows.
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
import { findEntity, primitiveKeyPoints } from './document.ts';
import { dist, scaleAbout } from './geometry.ts';
import { PATH_JOIN_TOL } from './path.ts';
import { distanceToEntity } from './spatial.ts';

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

/**
 * The measurable length of a calibration reference, or null if the entity cannot be one. Its ends
 * are world points, also for a line or stroke that belongs to a part.
 */
export function calibrationReference(doc: ProjectDocument, id: string): Reference | null {
  const e = findEntity(doc, id);
  const w = e && worldEntity(doc, e);
  if (!w) return null;
  if (w.kind === 'primitive') {
    const p = w.value;
    if (p.kind === 'segment')
      return { id, kind: 'segment', length: dist(p.start, p.end), origin: p.start, end: p.end };
  } else {
    const c = strokeChord(w.value);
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

// ---------- what a typed length takes with it ----------

/** Further than this from where the scale alone would put it (m), a point has been moved. */
const MOVED = 1e-9;

const ends = (p: Primitive): { start: Point; end: Point } | null => {
  if (p.kind === 'segment') return { start: p.start, end: p.end };
  if (p.kind === 'polyline' && !p.closed) return { start: p.points[0]!, end: p.points.at(-1)! };
  if (p.kind !== 'arc') return null;
  const at = (t: number) => ({
    x: p.center.x + p.radius * Math.cos(t),
    y: p.center.y + p.radius * Math.sin(t),
  });
  return { start: at(p.startAngle), end: at(p.startAngle + p.sweepAngle) };
};

function shifted(p: Primitive, d: Point): Primitive {
  const f = (q: Point) => ({ x: q.x + d.x, y: q.y + d.y });
  switch (p.kind) {
    case 'point':
      return { ...p, at: f(p.at) };
    case 'segment':
      return { ...p, start: f(p.start), end: f(p.end) };
    case 'polyline':
      return { ...p, points: p.points.map(f) as typeof p.points };
    default:
      return { ...p, center: f(p.center) };
  }
}

/**
 * Keep the pieces of a path joined. A typed line that kept its length ends short of (or past) the
 * next piece, so what follows moves along to its end, shapes and directions unchanged. In a loop
 * the difference is taken up by a line without a typed length (the last one).
 */
function joinChain(
  old: ReadonlyMap<string, Primitive>,
  now: Map<string, Primitive>,
  chain: readonly string[],
  referenceId: string,
): void {
  if (chain.length < 2) return;
  const was = chain.map((id) => ends(old.get(id)!));
  if (was.some((e) => !e)) return;
  // Which way round each piece is followed, from how the pieces met before.
  const near = (p: Point, i: number) => Math.min(dist(p, was[i]!.start), dist(p, was[i]!.end));
  const back = [near(was[0]!.start, 1) < near(was[0]!.end, 1)];
  const oldEnd = (i: number) => (back[i] ? was[i]!.start : was[i]!.end);
  const oldStart = (i: number) => (back[i] ? was[i]!.end : was[i]!.start);
  for (let i = 1; i < chain.length; i++) {
    const at = oldEnd(i - 1);
    back.push(dist(was[i]!.end, at) < dist(was[i]!.start, at));
    if (dist(oldStart(i), at) > PATH_JOIN_TOL) return; // was not joined before either
  }
  const start = (i: number) => ends(now.get(chain[i]!)!)![back[i] ? 'end' : 'start'];
  const end = (i: number) => ends(now.get(chain[i]!)!)![back[i] ? 'start' : 'end'];
  const move = (i: number, d: Point) => now.set(chain[i]!, shifted(now.get(chain[i]!)!, d));
  const to = (a: Point, b: Point) => ({ x: b.x - a.x, y: b.y - a.y });
  for (let i = 1; i < chain.length; i++)
    if (dist(start(i), end(i - 1)) > MOVED) move(i, to(start(i), end(i - 1)));
  const last = chain.length - 1;
  if (dist(oldEnd(last), oldStart(0)) > PATH_JOIN_TOL || dist(end(last), start(0)) <= MOVED) return;
  let free = last;
  const canGive = (p: Primitive) =>
    p.kind === 'segment' && p.typedLength === undefined && p.id !== referenceId;
  while (free >= 0 && !canGive(now.get(chain[free]!)!)) free--;
  if (free < 0) return;
  const d = to(end(last), start(0));
  for (let i = free + 1; i <= last; i++) move(i, d);
  const line = now.get(chain[free]!) as Extract<Primitive, { kind: 'segment' }>;
  const side = back[free] ? 'start' : 'end';
  now.set(line.id, { ...line, [side]: { x: line[side].x + d.x, y: line[side].y + d.y } });
}

/**
 * Where a point drawn on primitive `a` is once `a` has become `b` (same kind), or null when it is
 * not on it: the same share of the way along a line, or moved with any other shape.
 */
function follow(q: Point, a: Primitive, b: Primitive, k: number): Point | null {
  const size = a.kind === 'segment' ? dist(a.start, a.end) : 0;
  const tol = Math.max(1e-9, 1e-6 * size);
  if (a.kind === 'segment' && b.kind === 'segment') {
    if (size === 0) return null;
    const t =
      ((q.x - a.start.x) * (a.end.x - a.start.x) + (q.y - a.start.y) * (a.end.y - a.start.y)) / size ** 2;
    if (t < -1e-6 || t > 1 + 1e-6) return null;
    const on = (s: typeof a) => ({
      x: s.start.x + t * (s.end.x - s.start.x),
      y: s.start.y + t * (s.end.y - s.start.y),
    });
    return dist(on(a), q) <= tol ? on(b) : null;
  }
  const ka = primitiveKeyPoints(a);
  const kb = primitiveKeyPoints(b);
  // On its outline or at one of its key points (an arc's centre): it keeps its place relative to
  // the first key point, scaled.
  const on =
    ka.some((x) => dist(x.point, q) <= tol) || distanceToEntity({ kind: 'primitive', value: a }, q) <= tol;
  if (!on || !ka[0] || !kb[0]) return null;
  return {
    x: kb[0].point.x + (q.x - ka[0].point.x) * k,
    y: kb[0].point.y + (q.y - ka[0].point.y) * k,
  };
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

/** Primitives that did not simply scale, before and after. */
type Moved = readonly { from: Primitive; to: Primitive }[];

function scaleBody(b: Body, o: Point, k: number, isGround: boolean, moved: Moved): Body {
  // Where two pieces meet, the point goes with the one that moved further from plain scaling.
  const place = (q: Point, scaled: Point): Point => {
    let best = scaled;
    for (const m of moved) {
      const p = follow(q, m.from, m.to, k);
      if (p && dist(p, scaled) > dist(best, scaled) + MOVED) best = p;
    }
    return best;
  };
  if (isGround) {
    // Ground stays where it is; its reference points move with the content.
    return {
      ...b,
      referencePoints: b.referencePoints.map((rp) => {
        const w = bodyPointToWorld(b.pose, rp.x, rp.y);
        return { ...rp, ...worldToLocal(b.pose, place(w, scaleAbout(w, o, k))) };
      }),
    };
  }
  const pos = scaleAbout(b.pose, o, k);
  return {
    ...b,
    pose: { ...b.pose, x: pos.x, y: pos.y },
    referencePoints: b.referencePoints.map((rp) => {
      const p = place(rp, { x: rp.x * k, y: rp.y * k });
      return { ...rp, x: p.x, y: p.y };
    }),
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
  const old = new Map(doc.sketch.primitives.map((p) => [p.id, p]));
  const now = new Map(
    doc.sketch.primitives.map((p) => [p.id, scalePrimitive(p, about(p.ownerBodyId), k, ref, realLength)]),
  );
  for (const j of doc.model.joints)
    if (j.kind === 'pinOnPath' && 'primitiveIds' in j.path && j.path.primitiveIds.every((id) => old.has(id)))
      joinChain(old, now, j.path.primitiveIds, ref.id);
  const movedOf = (owner: string | undefined): Moved =>
    doc.sketch.primitives.flatMap((from) => {
      if (from.ownerBodyId !== owner) return [];
      const to = now.get(from.id)!;
      const scaled = primitiveKeyPoints(from).map((x) => scaleAbout(x.point, about(owner), k));
      return primitiveKeyPoints(to).some((x, i) => dist(x.point, scaled[i]!) > MOVED) ? [{ from, to }] : [];
    });
  return {
    parts: {
      sketch: {
        strokes: doc.sketch.strokes.map((s) => scaleStroke(s, about(s.ownerBodyId), k)),
        primitives: [...now.values()],
      },
      model: {
        ...doc.model,
        bodies: doc.model.bodies.map((b) =>
          b.id === doc.model.groundBodyId
            ? scaleBody(b, o, k, true, movedOf(undefined))
            : scaleBody(b, o, k, false, movedOf(b.id)),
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
