/**
 * Sweep studies (plan §6.6). A sweep is an ordinary joint from the part to ground plus a driver,
 * both flagged purpose "sweep", and a Study that samples the driver's input. In M2 a sweep of a
 * single free part is evaluated by direct pose computation (plan §15 M2); from M3 the solver
 * evaluates the same Study objects, so nothing here is throwaway.
 */

import type { Driver, Joint, Pose2, ProjectDocument, Study } from '@mechsketch/schema';
import { bodyById, partPivot, withPoses, worldToLocal } from './bodies.ts';
import type { Command } from './commands.ts';
import { bodyPointToWorld, type Point } from './coords.ts';
import { ulid } from './ids.ts';
import { evaluateMeasurement, type Evaluated } from './measure.ts';

export interface SweepSpec {
  bodyId: string;
  kind: 'slide' | 'rotate';
  name?: string;
  /** Slide direction in world (rad). */
  axisAngle?: number;
  /** Rotation centre in world. Defaults to the part's pivot. */
  centre?: Point;
  /** Travel relative to the current pose: metres (slide) or radians (rotate). */
  from: number;
  to: number;
  /** Number of intervals; the study has steps + 1 samples. */
  steps: number;
  /** Measurements to probe. Defaults to all. */
  measurementIds?: string[];
}

export class StudyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StudyError';
  }
}

export function createSweepCommand(
  doc: ProjectDocument,
  spec: SweepSpec,
): { command: Command; studyId: string } {
  const body = bodyById(doc, spec.bodyId);
  const ground = bodyById(doc, doc.model.groundBodyId)!;
  if (!body || body.id === ground.id) throw new StudyError('Pick a part to sweep.');
  if (!(spec.steps >= 1 && spec.steps <= 2000)) throw new StudyError('Steps must be between 1 and 2000.');
  if (!Number.isFinite(spec.from) || !Number.isFinite(spec.to) || spec.from === spec.to) {
    throw new StudyError('The sweep needs a range with two different ends.');
  }
  const anchor = spec.kind === 'rotate' ? (spec.centre ?? partPivot(doc, body.id)) : partPivot(doc, body.id);
  const gp = { id: ulid(), name: 'Sweep anchor', ...worldToLocal(ground.pose, anchor) };
  const bp = { id: ulid(), name: 'Sweep anchor', ...worldToLocal(body.pose, anchor) };
  const jointId = ulid();
  const joint: Joint =
    spec.kind === 'slide'
      ? {
          kind: 'prismatic',
          id: jointId,
          bodyA: ground.id,
          bodyB: body.id,
          purpose: 'sweep',
          pointA: gp.id,
          pointB: bp.id,
          axisAngle: (spec.axisAngle ?? 0) - ground.pose.theta,
        }
      : {
          kind: 'revolute',
          id: jointId,
          bodyA: ground.id,
          bodyB: body.id,
          purpose: 'sweep',
          pointA: gp.id,
          pointB: bp.id,
        };
  const theta0 = body.pose.theta - ground.pose.theta;
  const driver: Driver = {
    id: ulid(),
    jointId,
    coordinate: spec.kind === 'slide' ? 'displacement' : 'angle',
    law:
      spec.kind === 'slide'
        ? { kind: 'linear', start: spec.from, end: spec.to }
        : { kind: 'linear', start: theta0 + spec.from, end: theta0 + spec.to },
    purpose: 'sweep',
  };
  const studyId = ulid();
  const n = doc.studies.filter((s) => s.kind === 'sweep').length + 1;
  const study: Study = {
    id: studyId,
    name: spec.name ?? `${body.name} ${spec.kind === 'slide' ? 'slide' : 'rotation'} ${n}`,
    kind: 'sweep',
    driverIds: [driver.id],
    range: [0, 1],
    steps: Math.round(spec.steps),
    measurementIds: spec.measurementIds ?? doc.measurements.map((m) => m.id),
    onInvalid: 'continue',
  };
  return {
    studyId,
    command: {
      type: 'batch',
      commands: [
        {
          type: 'replace',
          items: {
            bodies: [
              { ...ground, referencePoints: [...ground.referencePoints, gp] },
              { ...body, referencePoints: [...body.referencePoints, bp] },
            ],
          },
        },
        { type: 'add', joints: [joint], drivers: [driver], studies: [study] },
      ],
    },
  };
}

export interface StudyResult {
  studyId: string;
  bodyId: string | null;
  coordinate: 'displacement' | 'angle';
  /** Input parameter s for each sample. */
  params: number[];
  /** Driven coordinate value for each sample (m or rad). */
  coords: number[];
  /** One per sample; null where the sample is invalid (shown as a gap, never interpolated). */
  poses: (Pose2 | null)[];
  valid: boolean[];
  /** Per measurement id, one evaluation per sample. */
  probes: Map<string, Evaluated[]>;
  /** Smallest clearance over all clearance probes and samples. */
  minClearance: { measurementId: string; index: number; value: number; overlap: boolean } | null;
  /** Measurements that fail their target, with the sample indices where they fail. */
  failures: { measurementId: string; indices: number[] }[];
  /** Set when the study cannot be evaluated here (and why). */
  message?: string;
}

function emptyResult(studyId: string, message: string): StudyResult {
  return {
    studyId,
    bodyId: null,
    coordinate: 'displacement',
    params: [],
    coords: [],
    poses: [],
    valid: [],
    probes: new Map(),
    minClearance: null,
    failures: [],
    message,
  };
}

/** Pose of the swept part when the sweep coordinate has `value` (direct, single free part). */
export function sweepPose(doc: ProjectDocument, joint: Joint, value: number): Pose2 | null {
  const ground = bodyById(doc, joint.bodyA);
  const body = bodyById(doc, joint.bodyB);
  if (!ground || !body || (joint.kind !== 'prismatic' && joint.kind !== 'revolute')) return null;
  const pa = ground.referencePoints.find((p) => p.id === joint.pointA);
  const pb = body.referencePoints.find((p) => p.id === joint.pointB);
  if (!pa || !pb) return null;
  const anchor = bodyPointToWorld(ground.pose, pa.x, pa.y);
  const theta = joint.kind === 'revolute' ? value + ground.pose.theta : body.pose.theta;
  let target = anchor;
  if (joint.kind === 'prismatic') {
    const a = joint.axisAngle + ground.pose.theta;
    target = { x: anchor.x + value * Math.cos(a), y: anchor.y + value * Math.sin(a) };
  }
  const c = Math.cos(theta);
  const s = Math.sin(theta);
  return { x: target.x - (c * pb.x - s * pb.y), y: target.y - (s * pb.x + c * pb.y), theta };
}

export function lawValue(d: Driver, s: number): number | null {
  return d.law.kind === 'linear' ? d.law.start + (d.law.end - d.law.start) * s : null;
}

/** Evaluate a sweep study by sampling its driver and computing the part's pose directly. */
export function evaluateStudy(doc: ProjectDocument, studyId: string): StudyResult {
  const study = doc.studies.find((s) => s.id === studyId);
  if (!study) return emptyResult(studyId, 'The study no longer exists.');
  if (study.driverIds.length !== 1)
    return emptyResult(studyId, 'Studies with several drivers need the solver (milestone 3).');
  const driver = doc.model.drivers.find((d) => d.id === study.driverIds[0]);
  const joint = driver && doc.model.joints.find((j) => j.id === driver.jointId);
  if (!driver || !joint) return emptyResult(studyId, 'Its driver or joint was deleted.');
  if (driver.law.kind !== 'linear')
    return emptyResult(studyId, 'Expression laws need the solver (milestone 3).');
  const others = doc.model.joints.filter(
    (j) => j.id !== joint.id && (j.bodyA === joint.bodyB || j.bodyB === joint.bodyB),
  );
  if (joint.bodyA !== doc.model.groundBodyId || others.length > 0) {
    return emptyResult(
      studyId,
      'This part is connected by other joints; sweeping it needs the solver (milestone 3).',
    );
  }
  const bodyId = joint.bodyB;
  const result: StudyResult = {
    studyId,
    bodyId,
    coordinate: driver.coordinate,
    params: [],
    coords: [],
    poses: [],
    valid: [],
    probes: new Map(study.measurementIds.map((id) => [id, []])),
    minClearance: null,
    failures: [],
  };
  const [s0, s1] = study.range as [number, number];
  for (let i = 0; i <= study.steps; i++) {
    const s = s0 + ((s1 - s0) * i) / study.steps;
    const v = lawValue(driver, s)!;
    const pose = sweepPose(doc, joint, v);
    result.params.push(s);
    result.coords.push(v);
    result.valid.push(pose !== null);
    result.poses.push(pose);
    if (!pose) {
      for (const id of study.measurementIds)
        result.probes
          .get(id)!
          .push({ id, broken: false, reason: 'invalid sample', scalar: null, status: null });
      continue;
    }
    const d = withPoses(doc, new Map([[bodyId, pose]]));
    for (const id of study.measurementIds) {
      const m = d.measurements.find((x) => x.id === id);
      if (!m) continue;
      const e = evaluateMeasurement(d, m);
      result.probes.get(id)!.push(e);
      if (e.value?.kind === 'clearance') {
        const c = e.value.result;
        if (!result.minClearance || c.distance < result.minClearance.value) {
          result.minClearance = { measurementId: id, index: i, value: c.distance, overlap: c.overlap };
        }
      }
    }
  }
  for (const [id, list] of result.probes) {
    const idx = list.flatMap((e, i) => (e.status === 'fail' ? [i] : []));
    if (idx.length) result.failures.push({ measurementId: id, indices: idx });
  }
  return result;
}

/** Pose of the swept part at sample i (for step mode). */
export function studyPoseAt(r: StudyResult, i: number): Pose2 | null {
  return r.poses[i] ?? null;
}

/** Sweep studies that drive a given part. */
export function studiesForPart(doc: ProjectDocument, bodyId: string): Study[] {
  return doc.studies.filter((st) =>
    st.driverIds.some((id) => {
      const d = doc.model.drivers.find((x) => x.id === id);
      const j = d && doc.model.joints.find((x) => x.id === d.jointId);
      return j?.bodyB === bodyId;
    }),
  );
}
