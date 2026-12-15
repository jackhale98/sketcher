/**
 * Mechanism probes (plan §11.1, M5): series over a study's samples, built from the solved poses
 * and the solver's rates. A series is one number per sample; an unsolved sample is null (a gap,
 * never interpolated).
 *
 * Rates come per unit of the driven input (per radian of a crank, per metre of a slider). With an
 * input speed (rad/s or m/s, constant), they become per second: velocity × speed,
 * acceleration × speed².
 */
import type { Measurement, PointRef, Pose2, ProjectDocument, Study, UnitSettings } from '@mechsketch/schema';
import { bodyById, withPoses } from './bodies.ts';
import { jointCoordinate } from './mechanism.ts';
import { metresToUnit } from './units.ts';
import type { Point } from './coords.ts';
import { primitiveKeyPoints } from './document.ts';
import type { StudyResult } from './study.ts';

/** What a series measures: decides its units on screen and in exports. */
export type SeriesQuantity =
  'length' | 'angle' | 'velocity' | 'angularVelocity' | 'acceleration' | 'angularAcceleration';

export interface ProbeSeries {
  /** Stable within a study: `<measurementId>[:x|:y|:speed|:vx|:vy|:accel]` or `part:<bodyId>:<angle|w|alpha>`. */
  id: string;
  label: string;
  quantity: SeriesQuantity;
  values: (number | null)[];
  /** The measurement it comes from, if any (for targets). */
  measurementId?: string;
}

export interface ProbeOptions {
  /** Input speed (rad/s for an angle input, m/s for a displacement); omit for per unit of input. */
  speed?: number;
}

/** A point fixed to a part: the part and the point in the part's frame. */
function pointOnPart(doc: ProjectDocument, r: PointRef): { bodyId: string; local: Point } | null {
  if (r.kind === 'bodyPoint') {
    const b = bodyById(doc, r.bodyId);
    const p = b?.referencePoints.find((q) => q.id === r.pointId);
    return b && p ? { bodyId: b.id, local: { x: p.x, y: p.y } } : null;
  }
  if (r.kind === 'primitivePoint') {
    const p = doc.sketch.primitives.find((q) => q.id === r.primitiveId);
    if (!p?.ownerBodyId) return null;
    const kp = primitiveKeyPoints(p).find((k) => k.role === r.role);
    return kp ? { bodyId: p.ownerBodyId, local: kp.point } : null;
  }
  return null;
}

/** Velocity of a body-fixed point: ṙ + θ̇·B(θ)p, with B(θ)p = R(θ + 90°)p. */
export function pointVelocity(pose: Pose2, rate: Pose2, p: Point): Point {
  const c = Math.cos(pose.theta);
  const s = Math.sin(pose.theta);
  return { x: rate.x + rate.theta * (-s * p.x - c * p.y), y: rate.y + rate.theta * (c * p.x - s * p.y) };
}

/** Acceleration of a body-fixed point: r̈ + θ̈·B(θ)p − θ̇²·R(θ)p. */
export function pointAcceleration(pose: Pose2, rate: Pose2, acc: Pose2, p: Point): Point {
  const c = Math.cos(pose.theta);
  const s = Math.sin(pose.theta);
  const w2 = rate.theta * rate.theta;
  return {
    x: acc.x + acc.theta * (-s * p.x - c * p.y) - w2 * (c * p.x - s * p.y),
    y: acc.y + acc.theta * (c * p.x - s * p.y) - w2 * (s * p.x + c * p.y),
  };
}

const scalarKinds = new Set<Measurement['kind']>(['distance', 'angle', 'clearance']);

/**
 * Every series a study offers: its measurements (positions as x and y), and for points on parts
 * their velocity and acceleration; for each moving part its angle, angular velocity and angular
 * acceleration. Rates need a motion solved with rates (`result.velocities`).
 */
export function studySeries(
  doc: ProjectDocument,
  study: Study,
  r: StudyResult,
  opts: ProbeOptions = {},
): ProbeSeries[] {
  void study;
  const k1 = opts.speed ?? 1;
  const k2 = k1 * k1;
  const out: ProbeSeries[] = [];
  const n = r.frames.length;
  const rates = r.velocities ?? [];
  const accs = r.accelerations ?? [];
  const hasRates = rates.some((x) => x);
  for (const m of doc.measurements) {
    const list = r.probes.get(m.id);
    if (!list) continue;
    if (scalarKinds.has(m.kind)) {
      out.push({
        id: m.id,
        label: m.name,
        quantity: m.kind === 'angle' ? 'angle' : 'length',
        values: list.map((e) => e.scalar),
        measurementId: m.id,
      });
    } else if (m.kind === 'position' || m.kind === 'delta') {
      const pick = (axis: 'x' | 'y') =>
        list.map((e) => {
          const v = e.value;
          if (!v) return null;
          if (v.kind === 'position') return v[axis];
          if (v.kind === 'delta') return axis === 'x' ? v.dx : v.dy;
          return null;
        });
      out.push({
        id: `${m.id}:x`,
        label: `${m.name} x`,
        quantity: 'length',
        values: pick('x'),
        measurementId: m.id,
      });
      out.push({
        id: `${m.id}:y`,
        label: `${m.name} y`,
        quantity: 'length',
        values: pick('y'),
        measurementId: m.id,
      });
    }
    if (m.kind === 'position' && hasRates) {
      const on = pointOnPart(doc, m.point);
      if (!on) continue;
      const v: (Point | null)[] = [];
      const a: (Point | null)[] = [];
      for (let i = 0; i < n; i++) {
        const pose = r.frames[i]?.get(on.bodyId);
        const rt = rates[i]?.get(on.bodyId);
        const ac = accs[i]?.get(on.bodyId);
        v.push(pose && rt ? pointVelocity(pose, rt, on.local) : null);
        a.push(pose && rt && ac ? pointAcceleration(pose, rt, ac, on.local) : null);
      }
      const scale = (xs: (Point | null)[], f: (p: Point) => number, k: number) =>
        xs.map((p) => (p ? f(p) * k : null));
      out.push(
        {
          id: `${m.id}:speed`,
          label: `${m.name} speed`,
          quantity: 'velocity',
          values: scale(v, (p) => Math.hypot(p.x, p.y), k1),
          measurementId: m.id,
        },
        {
          id: `${m.id}:vx`,
          label: `${m.name} velocity x`,
          quantity: 'velocity',
          values: scale(v, (p) => p.x, k1),
          measurementId: m.id,
        },
        {
          id: `${m.id}:vy`,
          label: `${m.name} velocity y`,
          quantity: 'velocity',
          values: scale(v, (p) => p.y, k1),
          measurementId: m.id,
        },
        {
          id: `${m.id}:accel`,
          label: `${m.name} acceleration`,
          quantity: 'acceleration',
          values: scale(a, (p) => Math.hypot(p.x, p.y), k2),
          measurementId: m.id,
        },
        {
          id: `${m.id}:ax`,
          label: `${m.name} acceleration x`,
          quantity: 'acceleration',
          values: scale(a, (p) => p.x, k2),
          measurementId: m.id,
        },
        {
          id: `${m.id}:ay`,
          label: `${m.name} acceleration y`,
          quantity: 'acceleration',
          values: scale(a, (p) => p.y, k2),
          measurementId: m.id,
        },
      );
    }
  }
  // Joints: angle or travel (prismatic, slot, path).
  const joints = doc.model.joints.filter(
    (j) => j.purpose === 'mechanism' && ['revolute', 'prismatic', 'pinInSlot', 'pinOnPath'].includes(j.kind),
  );
  if (joints.length && r.frames.some((f) => f)) {
    const values = joints.map(() => [] as (number | null)[]);
    for (const f of r.frames) {
      const d = f ? withPoses(doc, f) : null;
      joints.forEach((j, c) => values[c]!.push(d ? jointCoordinate(d, j) : null));
    }
    joints.forEach((j, c) => {
      const a = bodyById(doc, j.bodyA)?.name ?? 'a part';
      const b = bodyById(doc, j.bodyB)?.name ?? 'a part';
      const what = j.kind === 'revolute' ? 'angle' : 'travel';
      out.push({
        id: `joint:${j.id}`,
        label: `Joint ${a}–${b} ${what}`,
        quantity: j.kind === 'revolute' ? 'angle' : 'length',
        values: values[c]!,
      });
    });
  }
  // Parts: angle (from where it was drawn), and its rates.
  const first = r.frames.find((f) => f);
  if (first)
    for (const [id] of first) {
      const b = bodyById(doc, id);
      if (!b) continue;
      out.push({
        id: `part:${id}:angle`,
        label: `${b.name} angle`,
        quantity: 'angle',
        values: r.frames.map((f) => {
          const p = f?.get(id);
          return p ? p.theta - b.pose.theta : null;
        }),
      });
      if (!hasRates) continue;
      out.push(
        {
          id: `part:${id}:w`,
          label: `${b.name} angular velocity`,
          quantity: 'angularVelocity',
          values: rates.map((f) => (f?.get(id) ? f.get(id)!.theta * k1 : null)),
        },
        {
          id: `part:${id}:alpha`,
          label: `${b.name} angular acceleration`,
          quantity: 'angularAcceleration',
          values: accs.map((f) => (f?.get(id) ? f.get(id)!.theta * k2 : null)),
        },
      );
    }
  return out;
}

/** Display unit and factor from SI for a quantity: lengths in the document's unit, angles in degrees. */
export function seriesUnit(q: SeriesQuantity, u: UnitSettings): { unit: string; factor: number } {
  const len = { factor: metresToUnit(1, u.length), unit: u.length };
  const deg = 180 / Math.PI;
  switch (q) {
    case 'length':
      return len;
    case 'angle':
      return { factor: deg, unit: '°' };
    case 'velocity':
      return { factor: len.factor, unit: `${len.unit}/s` };
    case 'acceleration':
      return { factor: len.factor, unit: `${len.unit}/s²` };
    case 'angularVelocity':
      return { factor: deg, unit: '°/s' };
    case 'angularAcceleration':
      return { factor: deg, unit: '°/s²' };
  }
}

/** Seconds at each sample when the input runs at a constant `speed` (rad/s or m/s). */
export function sampleTimes(r: StudyResult, speed: number): number[] {
  const c0 = r.coords[0] ?? 0;
  return r.coords.map((c) => Math.abs(c - c0) / Math.abs(speed));
}
