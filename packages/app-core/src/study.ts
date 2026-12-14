/**
 * Sweep studies (plan §6.6). A sweep is an ordinary joint from the part to ground plus a driver,
 * both flagged purpose "sweep", and a Study that samples the driver's input. In M2 a sweep of a
 * single free part was evaluated by direct pose computation (plan §15 M2); from M4 the solver
 * evaluates every study (sweeps of connected parts included), and the direct path remains as a
 * test oracle.
 */

import type { Driver, Joint, Pose2, ProjectDocument, Study } from '@mechsketch/schema';
import { bodyById, partPivot, withPoses, worldToLocal } from './bodies.ts';
import type { Command } from './commands.ts';
import { bodyPointToWorld, type Point } from './coords.ts';
import { ulid } from './ids.ts';
import { buildSolverModel, posesFromQ, studyInputs } from './mechanism.ts';
import { evaluateMeasurement, type Evaluated } from './measure.ts';
import { SAMPLE_UNSOLVED, SAMPLE_VALID, type SolverApi } from './solver/api.ts';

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
  /** The part the study's first driver moves (body B of its joint). */
  bodyId: string | null;
  coordinate: 'displacement' | 'angle';
  /** Input parameter s for each sample. */
  params: number[];
  /** Driven coordinate value for each sample (m or rad). */
  coords: number[];
  /** Poses of every moving part per sample; null where unsolved (a gap, never interpolated). */
  frames: (ReadonlyMap<string, Pose2> | null)[];
  /** Per sample: SAMPLE_VALID (0), SAMPLE_LIMIT (1, solved but a limit is exceeded), SAMPLE_UNSOLVED (2). */
  codes: number[];
  /** codes === 0. */
  valid: boolean[];
  /** Per measurement id, one evaluation per sample. */
  probes: Map<string, Evaluated[]>;
  /** Smallest clearance over all clearance probes and solved samples. */
  minClearance: { measurementId: string; index: number; value: number; overlap: boolean } | null;
  /** Measurements that fail their target, with the sample indices where they fail. */
  failures: { measurementId: string; indices: number[] }[];
  /** Where and why sampling stopped early (solver), if it did. */
  stop?: { index: number; text: string };
  /** The solver's summary (limits exceeded, singular passages, …). */
  solverMessage?: string;
  /** Set when the study cannot be evaluated at all (and why). */
  message?: string;
}

function emptyResult(studyId: string, message: string): StudyResult {
  return {
    studyId,
    bodyId: null,
    coordinate: 'displacement',
    params: [],
    coords: [],
    frames: [],
    codes: [],
    valid: [],
    probes: new Map(),
    minClearance: null,
    failures: [],
    message,
  };
}

/** Evaluate a study's measurements at each solved frame (probes, minimum clearance, failures). */
function probe(doc: ProjectDocument, study: Study, r: StudyResult): StudyResult {
  r.probes = new Map(study.measurementIds.map((id) => [id, []]));
  r.frames.forEach((frame, i) => {
    if (!frame) {
      for (const id of study.measurementIds)
        r.probes.get(id)!.push({ id, broken: false, reason: 'unsolved sample', scalar: null, status: null });
      return;
    }
    const d = withPoses(doc, frame);
    for (const id of study.measurementIds) {
      const m = d.measurements.find((x) => x.id === id);
      if (!m) continue;
      const e = evaluateMeasurement(d, m);
      r.probes.get(id)!.push(e);
      if (e.value?.kind === 'clearance') {
        const c = e.value.result;
        if (!r.minClearance || c.distance < r.minClearance.value) {
          r.minClearance = { measurementId: id, index: i, value: c.distance, overlap: c.overlap };
        }
      }
    }
  });
  for (const [id, list] of r.probes) {
    const idx = list.flatMap((e, i) => (e.status === 'fail' ? [i] : []));
    if (idx.length) r.failures.push({ measurementId: id, indices: idx });
  }
  return r;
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

/**
 * Evaluate a sweep of a single free part by direct pose computation (closed form). The app
 * evaluates every study with the solver ({@link evaluateStudyWithSolver}); this stays as the
 * independent oracle the solver-backed path is tested against.
 */
export function evaluateStudy(doc: ProjectDocument, studyId: string): StudyResult {
  const study = doc.studies.find((s) => s.id === studyId);
  if (!study) return emptyResult(studyId, 'The study no longer exists.');
  if (study.driverIds.length !== 1) return emptyResult(studyId, 'Direct evaluation handles one driver.');
  const driver = doc.model.drivers.find((d) => d.id === study.driverIds[0]);
  const joint = driver && doc.model.joints.find((j) => j.id === driver.jointId);
  if (!driver || !joint) return emptyResult(studyId, 'Its driver or joint was deleted.');
  if (driver.law.kind !== 'linear') return emptyResult(studyId, 'Direct evaluation handles linear laws.');
  const others = doc.model.joints.filter(
    (j) =>
      j.id !== joint.id && j.purpose === 'mechanism' && (j.bodyA === joint.bodyB || j.bodyB === joint.bodyB),
  );
  if (joint.bodyA !== doc.model.groundBodyId || others.length > 0) {
    return emptyResult(studyId, 'Direct evaluation handles a single free part.');
  }
  const bodyId = joint.bodyB;
  const result: StudyResult = { ...emptyResult(studyId, ''), bodyId, coordinate: driver.coordinate };
  delete result.message;
  const [s0, s1] = study.range as [number, number];
  for (let i = 0; i <= study.steps; i++) {
    const s = s0 + ((s1 - s0) * i) / study.steps;
    const v = lawValue(driver, s)!;
    const pose = sweepPose(doc, joint, v);
    result.params.push(s);
    result.coords.push(v);
    result.frames.push(pose ? new Map([[bodyId, pose]]) : null);
    result.codes.push(pose ? 0 : 2);
    result.valid.push(pose !== null);
  }
  return probe(doc, study, result);
}

/**
 * Evaluate any study (sweep or motion) with the solver's sampler: branch continuity, limits and
 * stops as ADR-003. Parts not in the mechanism keep their authored poses.
 */
export async function evaluateStudyWithSolver(
  solver: SolverApi,
  doc: ProjectDocument,
  studyId: string,
): Promise<StudyResult> {
  const study = doc.studies.find((s) => s.id === studyId);
  if (!study) return emptyResult(studyId, 'The study no longer exists.');
  const build = buildSolverModel(doc, { studyId });
  const first = build.drivers.find((d) => d.id === study.driverIds[0]);
  if (!first) return emptyResult(studyId, 'Its driver or joint was deleted.');
  const ins = studyInputs(doc, study, build);
  if (typeof ins === 'string') return emptyResult(studyId, ins);
  const joint = build.joints.find((j) => j.id === first.jointId)!;
  let info;
  try {
    info = await solver.loadModel(build.model);
  } catch (e) {
    return emptyResult(
      studyId,
      `The mechanism could not be loaded: ${e instanceof Error ? e.message : String(e)}`,
    );
  }
  try {
    const r = await solver.sample(
      info.handle,
      {
        inputs: ins.inputs,
        start: info.initialPose,
        inputRates: ins.rates,
        inputAccels: ins.accels,
        stopOnLimit: study.onInvalid === 'stop',
      },
      { channel: `study:${studyId}` },
    );
    const n = info.nCoords;
    const codes = Array.from(r.codes);
    const result: StudyResult = {
      ...emptyResult(studyId, ''),
      bodyId: joint.bodyB === doc.model.groundBodyId ? joint.bodyA : joint.bodyB,
      coordinate: first.coordinate,
      params: ins.params,
      coords: ins.coords,
      frames: codes.map((c, k) => (c === SAMPLE_UNSOLVED ? null : posesFromQ(info.bodyIds, r.q, k * n))),
      codes,
      valid: codes.map((c) => c === SAMPLE_VALID),
      solverMessage: r.status.message,
    };
    delete result.message;
    if (r.stoppedAt !== null) result.stop = { index: r.stoppedAt, text: r.status.message };
    return probe(doc, study, result);
  } finally {
    void solver.unload(info.handle).catch(() => undefined);
  }
}

/** Pose of the study's primary part at sample i (for step mode). */
export function studyPoseAt(r: StudyResult, i: number): Pose2 | null {
  return (r.bodyId && r.frames[i]?.get(r.bodyId)) || null;
}

/** Studies whose drivers move a given part directly. */
export function studiesForPart(doc: ProjectDocument, bodyId: string): Study[] {
  return doc.studies.filter((st) =>
    st.driverIds.some((id) => {
      const d = doc.model.drivers.find((x) => x.id === id);
      const j = d && doc.model.joints.find((x) => x.id === d.jointId);
      return j?.bodyB === bodyId || j?.bodyA === bodyId;
    }),
  );
}
