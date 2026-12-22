/**
 * Mechanisms (plan §5.4, §8.4): the bridge from the project document to the solver.
 *
 * The document stores joints between parts by reference-point ids, drivers with laws, and
 * studies. The solver sees a compact SolverModel (docs/architecture/solver-api.md): points as
 * coordinates in body frames, one input per driver. This module builds that model, the inputs a
 * study samples, and the commands that create drivers and motion studies.
 *
 * Which joints take part: every `mechanism` joint; `sweep` joints only while their own study is
 * evaluated (a sweep is a temporary joint + driver, §8.6). Only parts reached by an included
 * joint are solver bodies; every other part keeps its authored pose.
 */

import type { Body, Driver, Joint, Pose2, ProjectDocument, Study } from '@mechsketch/schema';
import { mechanismView } from './layers.ts';
import { bodyById, jointBodies, partsLeftEmpty } from './bodies.ts';
import type { Command } from './commands.ts';
import { bodyPointToWorld } from './coords.ts';
import { ulid } from './ids.ts';
import { studyName } from './names.ts';
import { buildPath, PathCurve, PathError } from './path.ts';
import type { SolverDriver, SolverJoint, SolverModel } from './solver/api.ts';

export interface MechanismBuild {
  model: SolverModel;
  /** Moving bodies in solver order (q layout). */
  bodyIds: string[];
  /** Included joints and drivers (document objects), in solver order. */
  joints: Joint[];
  drivers: Driver[];
  /** Problems that made a joint or driver unusable (it was left out). */
  issues: string[];
  /**
   * Parts held where they are for this study (solver-only fixed joints to ground, never stored):
   * a sweep moves its part relative to the part its path or anchor is on, so that part must not
   * drift when nothing else ties it to the ground.
   */
  held: string[];
  /** Changes whenever the solver model's structure changes (not on pose changes). */
  key: string;
}

type Vec2 = [number, number];

export function refPoint(b: Body | undefined, id: string): Vec2 | null {
  const p = b?.referencePoints.find((r) => r.id === id);
  return p ? [p.x, p.y] : null;
}

/** Drivers and joints that belong to a study (its sweep joints are included only then). */
function studyParts(
  doc: ProjectDocument,
  study: Study | undefined,
): { drivers: Set<string>; joints: Set<string> } {
  const drivers = new Set(study?.driverIds ?? []);
  const joints = new Set<string>();
  for (const d of doc.model.drivers) if (drivers.has(d.id)) joints.add(d.jointId);
  return { drivers, joints };
}

/** Build the solver model for the document's mechanism, optionally including a study's sweep joints. */
export function buildSolverModel(doc0: ProjectDocument, opts: { studyId?: string } = {}): MechanismBuild {
  // Parts on layers kept out of the mechanism take no part (their joints are left out).
  const doc = mechanismView(doc0);
  const study = opts.studyId ? doc.studies.find((s) => s.id === opts.studyId) : undefined;
  const own = studyParts(doc, study);
  const ground = doc.model.groundBodyId;
  const issues: string[] = [];
  const joints: Joint[] = [];
  const sjoints: SolverJoint[] = [];
  const moving = new Set<string>();

  for (const j of doc.model.joints) {
    if (j.purpose === 'sweep' && !own.joints.has(j.id)) continue;
    const a = bodyById(doc, j.bodyA);
    const b = bodyById(doc, j.bodyB);
    if (!a || !b) {
      issues.push(`Joint ${j.id} refers to a deleted part.`);
      continue;
    }
    const limits = j.limits ? { ...j.limits } : undefined;
    let sj: SolverJoint | null = null;
    switch (j.kind) {
      case 'revolute':
      case 'fixed':
      case 'prismatic': {
        const pa = refPoint(a, j.pointA);
        const pb = refPoint(b, j.pointB);
        if (!pa || !pb) break;
        if (j.kind === 'revolute')
          sj = {
            kind: 'revolute',
            id: j.id,
            bodyA: a.id,
            bodyB: b.id,
            pointA: pa,
            pointB: pb,
            ...(limits ? { limits } : {}),
          };
        else if (j.kind === 'fixed')
          sj = {
            kind: 'fixed',
            id: j.id,
            bodyA: a.id,
            bodyB: b.id,
            pointA: pa,
            pointB: pb,
            relativeAngle: j.relativeAngle,
          };
        else
          sj = {
            kind: 'prismatic',
            id: j.id,
            bodyA: a.id,
            bodyB: b.id,
            pointA: pa,
            pointB: pb,
            axisAngle: j.axisAngle,
            // The schema fixes the relative rotation implicitly: it is the authored one.
            relativeAngle: b.pose.theta - a.pose.theta,
            ...(limits ? { limits } : {}),
          };
        break;
      }
      case 'pinInSlot': {
        const s0 = refPoint(a, j.slotStart);
        const s1 = refPoint(a, j.slotEnd);
        const pin = refPoint(b, j.pin);
        if (s0 && s1 && pin)
          sj = {
            kind: 'pinInSlot',
            id: j.id,
            bodyA: a.id,
            bodyB: b.id,
            slotStart: s0,
            slotEnd: s1,
            pin,
            ...(limits ? { limits } : {}),
          };
        break;
      }
      case 'pinOnPath': {
        const pin = refPoint(b, j.pin);
        if (!pin) break;
        try {
          const path = buildPath(doc, j.path, a.id);
          sj = {
            kind: 'pinOnPath',
            id: j.id,
            bodyA: a.id,
            bodyB: b.id,
            path: { segments: path.segments, closed: path.closed },
            pin,
            orientation: j.orientation,
            relativeAngle: j.relativeAngle,
            ...(limits ? { limits } : {}),
          };
        } catch (e) {
          if (!(e instanceof PathError)) throw e;
          issues.push(`Joint ${j.id}: ${e.message}`);
          continue;
        }
        break;
      }
      case 'belt':
        // A belt is the gear equation without the mesh: open turns both pulleys the same way
        // (the internal-mesh sign), crossed turns them opposite ways (external).
        sj = {
          kind: 'gear',
          id: j.id,
          bodyA: a.id,
          bodyB: b.id,
          radiusA: j.radiusA,
          radiusB: j.radiusB,
          mesh: j.crossed ? 'external' : 'internal',
          thetaA0: j.thetaA0,
          thetaB0: j.thetaB0,
        };
        break;
      case 'rackPinion':
        sj = {
          kind: 'rackPinion',
          id: j.id,
          bodyA: a.id,
          bodyB: b.id,
          radius: j.radius,
          axisAngle: j.axisAngle,
          thetaA0: j.thetaA0,
          originB0: [j.originB0.x, j.originB0.y],
        };
        break;
      case 'rope': {
        if (j.stops.some((st) => !bodyById(doc, st.body))) break;
        sj = {
          kind: 'rope',
          id: j.id,
          elements: j.stops.map((st) => ({
            body: st.body,
            center: [st.center.x, st.center.y] as Vec2,
            radius: st.radius,
            side: st.side,
            ...(st.drum ? { drum: { ...st.drum } } : {}),
          })),
          length: j.length,
        };
        break;
      }
      case 'gear':
        sj = {
          kind: 'gear',
          id: j.id,
          bodyA: a.id,
          bodyB: b.id,
          radiusA: j.radiusA,
          radiusB: j.radiusB,
          mesh: j.mesh,
          thetaA0: j.thetaA0,
          thetaB0: j.thetaB0,
        };
        break;
    }
    if (!sj) {
      issues.push(`Joint ${j.id} refers to a point that no longer exists.`);
      continue;
    }
    joints.push(j);
    sjoints.push(sj);
    for (const id of jointBodies(j)) if (id !== ground) moving.add(id);
  }

  const included = new Set(joints.map((j) => j.id));
  const drivers: Driver[] = [];
  const sdrivers: SolverDriver[] = [];
  for (const d of doc.model.drivers) {
    if (d.purpose === 'sweep' && !own.drivers.has(d.id)) continue;
    if (!included.has(d.jointId)) continue;
    drivers.push(d);
    sdrivers.push({ id: d.id, jointId: d.jointId, coordinate: d.coordinate });
  }

  // A sweep's bodyA that the mechanism does not tie to ground stays put during its study.
  const held: string[] = [];
  const tied = new Set([ground]);
  const mech = joints.filter((j) => j.purpose === 'mechanism');
  for (let grew = true; grew;) {
    grew = false;
    for (const j of mech) {
      const bs = jointBodies(j);
      if (bs.some((x) => tied.has(x)) && bs.some((x) => !tied.has(x))) {
        for (const x of bs) tied.add(x);
        grew = true;
      }
    }
  }
  // A part with nothing drawn in it still holds its joints (documents from before erasing the
  // last ink removed the part): name it, since it can lock the mechanism unseen.
  for (const id of partsLeftEmpty(doc))
    if (moving.has(id))
      issues.push(
        `${bodyById(doc, id)!.name} has nothing drawn in it but is still joined, which can lock the mechanism.`,
      );
  // Parts joined to each other but not to the ground float as a whole: say so, and how to fix it.
  if (!study) {
    const floating = doc.model.bodies.filter((b) => moving.has(b.id) && !tied.has(b.id)).map((b) => b.name);
    if (floating.length)
      issues.push(
        `Nothing ties ${floating.length > 3 ? `${floating.slice(0, 3).join(', ')} and ${floating.length - 3} more` : floating.join(', ')} to the ground, so ${floating.length > 1 ? 'they float' : 'it floats'}. Pick Joint → Ground and tap the base part.`,
      );
  }
  const g0 = bodyById(doc, ground)!;
  for (const j of joints) {
    if (j.purpose !== 'sweep' || tied.has(j.bodyA) || held.includes(j.bodyA)) continue;
    const a = bodyById(doc, j.bodyA)!;
    held.push(a.id);
    const c = Math.cos(g0.pose.theta);
    const sn = Math.sin(g0.pose.theta);
    const dx = a.pose.x - g0.pose.x;
    const dy = a.pose.y - g0.pose.y;
    sjoints.push({
      kind: 'fixed',
      id: `hold:${a.id}`,
      bodyA: ground,
      bodyB: a.id,
      pointA: [c * dx + sn * dy, -sn * dx + c * dy],
      pointB: [0, 0],
      relativeAngle: a.pose.theta - g0.pose.theta,
    });
  }

  // Bodies in document order, so q's layout is stable.
  const bodies = doc.model.bodies.filter((b) => moving.has(b.id));
  const g = bodyById(doc, ground)!;
  const model: SolverModel = {
    ground: { id: g.id, pose: { ...g.pose } },
    bodies: bodies.map((b) => ({ id: b.id, pose: { ...b.pose } })),
    joints: sjoints,
    drivers: sdrivers,
  };
  // Structure only: poses change on every drag and must not force a reload. The prismatic
  // relative angle comes from poses but is invariant while the joint holds.
  const key = JSON.stringify({
    g: g.id,
    b: bodies.map((b) => b.id),
    j: sjoints.map((j) =>
      j.kind === 'prismatic' ? { ...j, relativeAngle: 0 } : j.id.startsWith('hold:') ? { id: j.id } : j,
    ),
    d: sdrivers,
  });
  return { model, bodyIds: bodies.map((b) => b.id), joints, drivers, issues, held, key };
}

/** Value of a joint's coordinate at the document's current poses (null for fixed and gear). */
export function jointCoordinate(doc: ProjectDocument, j: Joint): number | null {
  const a = bodyById(doc, j.bodyA);
  const b = bodyById(doc, j.bodyB);
  if (!a || !b) return null;
  switch (j.kind) {
    case 'revolute':
      return b.pose.theta - a.pose.theta;
    case 'prismatic':
    case 'pinInSlot': {
      const pa = refPoint(a, j.kind === 'prismatic' ? j.pointA : j.slotStart);
      const pb = refPoint(b, j.kind === 'prismatic' ? j.pointB : j.pin);
      if (!pa || !pb) return null;
      let dir: number;
      if (j.kind === 'prismatic') dir = j.axisAngle;
      else {
        const s1 = refPoint(a, j.slotEnd);
        if (!s1) return null;
        dir = Math.atan2(s1[1] - pa[1], s1[0] - pa[0]);
      }
      const wa = bodyPointToWorld(a.pose, pa[0], pa[1]);
      const wb = bodyPointToWorld(b.pose, pb[0], pb[1]);
      const e = a.pose.theta + dir;
      return (wb.x - wa.x) * Math.cos(e) + (wb.y - wa.y) * Math.sin(e);
    }
    case 'pinOnPath': {
      const pin = refPoint(b, j.pin);
      if (!pin) return null;
      try {
        const curve = new PathCurve(buildPath(doc, j.path, a.id));
        const w = bodyPointToWorld(b.pose, pin[0], pin[1]);
        const c = Math.cos(a.pose.theta);
        const sn = Math.sin(a.pose.theta);
        const dx = w.x - a.pose.x;
        const dy = w.y - a.pose.y;
        return curve.closest({ x: c * dx + sn * dy, y: -sn * dx + c * dy });
      } catch (e) {
        if (e instanceof PathError) return null;
        throw e;
      }
    }
    default:
      return null;
  }
}

/** World position where a joint is drawn (its point on body B; the gear's B centre). */
export function jointWorldPoint(doc: ProjectDocument, j: Joint): { x: number; y: number } | null {
  const b = bodyById(doc, j.bodyB);
  if (!b) return null;
  if (j.kind === 'rope') {
    const st = j.stops[j.stops.length - 1]!;
    const sb = bodyById(doc, st.body);
    return sb ? bodyPointToWorld(sb.pose, st.center.x, st.center.y) : null;
  }
  const id =
    j.kind === 'pinInSlot' || j.kind === 'pinOnPath'
      ? j.pin
      : j.kind === 'gear' || j.kind === 'belt' || j.kind === 'rackPinion'
        ? null
        : j.pointB;
  if (id === null) return { x: b.pose.x, y: b.pose.y };
  const p = refPoint(b, id);
  return p ? bodyPointToWorld(b.pose, p[0], p[1]) : null;
}

export interface StudyInputs {
  /** steps+1 samples × drivers, row-major (solver driver order). */
  inputs: Float64Array;
  rates: Float64Array;
  accels: Float64Array;
  /** Input parameter s per sample. */
  params: number[];
  /** The study's first driver coordinate per sample. */
  coords: number[];
}

/**
 * Inputs for sampling a study: its drivers follow their (linear) laws over the study range;
 * every other driver is held at its current coordinate.
 */
export function studyInputs(doc: ProjectDocument, study: Study, build: MechanismBuild): StudyInputs | string {
  const n = study.steps + 1;
  const k = build.drivers.length;
  const [s0, s1] = study.range as [number, number];
  const inputs = new Float64Array(n * k);
  const rates = new Float64Array(n * k);
  const accels = new Float64Array(n * k);
  const params: number[] = [];
  const coords: number[] = [];
  const first = study.driverIds[0];
  for (let c = 0; c < k; c++) {
    const d = build.drivers[c]!;
    const driven = study.driverIds.includes(d.id);
    if (driven && d.law.kind !== 'linear')
      return 'Expression laws are not supported yet; use a linear range.';
    const joint = build.joints.find((j) => j.id === d.jointId)!;
    const held = jointCoordinate(doc, joint);
    if (!driven && held === null) return `Driver ${d.id} has no coordinate to hold.`;
    for (let i = 0; i < n; i++) {
      const s = s0 + ((s1 - s0) * i) / study.steps;
      if (c === 0) params.push(s);
      if (driven && d.law.kind === 'linear') {
        const v = d.law.start + (d.law.end - d.law.start) * s;
        inputs[i * k + c] = v;
        rates[i * k + c] = d.law.end - d.law.start;
        if (d.id === first) coords[i] = v;
      } else {
        inputs[i * k + c] = held!;
      }
    }
  }
  if (!build.drivers.some((d) => d.id === first)) return 'The study’s driver is not part of the mechanism.';
  return { inputs, rates, accels, params, coords };
}

/** Body poses from a solver q vector. */
export function posesFromQ(bodyIds: readonly string[], q: ArrayLike<number>, offset = 0): Map<string, Pose2> {
  const m = new Map<string, Pose2>();
  bodyIds.forEach((id, i) => {
    const o = offset + 3 * i;
    m.set(id, { x: q[o]!, y: q[o + 1]!, theta: q[o + 2]! });
  });
  return m;
}

/** Joints touching a part (mechanism joints only). */
export function jointsOf(doc: ProjectDocument, bodyId: string): Joint[] {
  return doc.model.joints.filter(
    (j) => j.purpose === 'mechanism' && (j.bodyA === bodyId || j.bodyB === bodyId),
  );
}

export interface DriveSpec {
  jointId: string;
  /** Travel from the current coordinate (rad or m). Default: one turn, or 50 mm. */
  travel?: number;
  steps?: number;
  name?: string;
}

/** Drive a joint: a mechanism driver from the current coordinate plus a motion study over it. */
export function createDriveCommand(
  doc: ProjectDocument,
  spec: DriveSpec,
): { command: Command; studyId: string } | string {
  const j = doc.model.joints.find((x) => x.id === spec.jointId);
  if (!j) return 'That joint no longer exists.';
  if (!isDrivable(j))
    return 'Welds, gear meshes, belts and racks cannot be driven; drive one of the axles or the rack’s slider.';
  if (doc.model.drivers.some((d) => d.jointId === j.id)) return 'This joint is already driven.';
  const now = jointCoordinate(doc, j);
  if (now === null) return 'This joint’s points are missing.';
  const angle = j.kind === 'revolute';
  const travel = spec.travel ?? (angle ? 2 * Math.PI : 0.05);
  // The joint's range, where set, is the motion: from its lower end to its upper one (or from
  // where the joint is now to the one end that is set).
  const { min, max } = spec.travel === undefined ? (j.limits ?? {}) : {};
  const [start, end] =
    min !== undefined && max !== undefined
      ? [min, max]
      : max !== undefined && max !== now
        ? [now, max]
        : min !== undefined && min !== now
          ? [now, min]
          : [now, now + travel];
  const driver: Driver = {
    id: ulid(),
    jointId: j.id,
    coordinate: angle ? 'angle' : 'displacement',
    law: { kind: 'linear', start, end },
    purpose: 'mechanism',
  };
  const n = doc.studies.filter((s) => s.kind === 'motion').length + 1;
  const study: Study = {
    id: ulid(),
    name: spec.name ?? studyName(doc, n, (k) => `Motion ${k}`),
    kind: 'motion',
    driverIds: [driver.id],
    range: [0, 1],
    steps: spec.steps ?? (angle ? 72 : 50),
    measurementIds: doc.measurements.map((m) => m.id),
    onInvalid: 'continue',
  };
  return { command: { type: 'add', drivers: [driver], studies: [study] }, studyId: study.id };
}

/** Joints a driver can attach to (they have a coordinate). */
export function isDrivable(j: Joint): boolean {
  return j.kind !== 'fixed' && j.kind !== 'gear' && j.kind !== 'belt' && j.kind !== 'rackPinion';
}

/**
 * Change a motion study's range (from/to in the driven coordinate: radians or metres) and step
 * count, as one command on its driver and the study.
 */
export function motionRangeCommand(
  doc: ProjectDocument,
  studyId: string,
  spec: { from: number; to: number; steps: number },
): Command | string {
  const study = doc.studies.find((s) => s.id === studyId);
  const driver = study && doc.model.drivers.find((d) => d.id === study.driverIds[0]);
  if (!study || !driver) return 'That motion no longer exists.';
  if (![spec.from, spec.to].every(Number.isFinite) || spec.from === spec.to)
    return 'The motion needs a range with two different ends.';
  const steps = Math.round(spec.steps);
  if (!(steps >= 1 && steps <= 2000)) return 'Steps must be between 1 and 2000.';
  return {
    type: 'replace',
    items: {
      drivers: [{ ...driver, law: { kind: 'linear', start: spec.from, end: spec.to } }],
      studies: [{ ...study, steps }],
    },
  };
}
