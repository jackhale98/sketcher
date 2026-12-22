/**
 * Sweep studies (plan §6.6). A sweep is an ordinary joint from the part to ground plus a driver,
 * both flagged purpose "sweep", and a Study that samples the driver's input. In M2 a sweep of a
 * single free part was evaluated by direct pose computation (plan §15 M2); from M4 the solver
 * evaluates every study (sweeps of connected parts included), and the direct path remains as a
 * test oracle.
 */

import type { Driver, Joint, PathRef, Pose2, ProjectDocument, Study } from '@mechsketch/schema';
import { bodyById, partPivot, withPoses, worldToLocal } from './bodies.ts';
import type { Command } from './commands.ts';
import { bodyPointToWorld, type Point } from './coords.ts';
import { ulid } from './ids.ts';
import { clampName, NAME_MAX, studyName } from './names.ts';
import { buildSolverModel, jointCoordinate, posesFromQ, studyInputs } from './mechanism.ts';
import { evaluateMeasurement, type Evaluated } from './measure.ts';
import { formatLength } from './units.ts';
import { buildPath, PathCurve, PathError, pathOwner, TANGENT_CORNER_LIMIT } from './path.ts';
import { SAMPLE_UNSOLVED, SAMPLE_VALID, type SolverApi } from './solver/api.ts';

export interface SweepSpec {
  bodyId: string;
  /** slide: straight line; rotate: about a point; path: along drawn geometry (ADR-013). */
  kind: 'slide' | 'rotate' | 'path';
  name?: string;
  /** path: the geometry to follow (on ground, or on another part). */
  path?: PathRef;
  /** path: keep the part's angle, or turn it with the path's direction. */
  orientation?: 'fixed' | 'tangent';
  /** path: the point of the part that rides the path (world). Defaults to the part's pivot. */
  pin?: Point;
  /** Slide direction in world (rad). */
  axisAngle?: number;
  /** Rotation centre in world. Defaults to the part's pivot. */
  centre?: Point;
  /** Travel relative to the current pose: metres (slide) or radians (rotate); for a path,
   * distance along the path from its start (m). */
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
  if (spec.kind === 'slide' && !Number.isFinite(spec.axisAngle ?? 0))
    throw new StudyError('The direction of the slide must be a number.');
  if (spec.kind === 'path') return createPathSweep(doc, spec, body.id);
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
    name:
      spec.name ??
      studyName(doc, n, (k) =>
        clampName(body.name, NAME_MAX, ` ${spec.kind === 'slide' ? 'slide' : 'rotation'} ${k}`),
      ),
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

function createPathSweep(
  doc: ProjectDocument,
  spec: SweepSpec,
  bodyId: string,
): { command: Command; studyId: string } {
  const body = bodyById(doc, bodyId)!;
  if (!spec.path) throw new StudyError('Pick the path to follow.');
  const ownerId = pathOwner(doc, spec.path);
  if (!ownerId) throw new StudyError('The path was deleted.');
  if (ownerId === bodyId)
    throw new StudyError('The path is part of this part; draw it on the ground or another part.');
  const owner = bodyById(doc, ownerId)!;
  let built;
  try {
    built = buildPath(doc, spec.path, ownerId);
  } catch (e) {
    if (e instanceof PathError) throw new StudyError(e.message);
    throw e;
  }
  const orientation = spec.orientation ?? 'fixed';
  if (orientation === 'tangent' && built.maxCorner > TANGENT_CORNER_LIMIT)
    throw new StudyError(
      `The path has a sharp corner (${Math.round((built.maxCorner * 180) / Math.PI)}°), so the part cannot turn with it. Keep it upright, or round the corner with an arc.`,
    );
  const curve = new PathCurve(built);
  const pinWorld = spec.pin ?? partPivot(doc, bodyId);
  const pinA = worldToLocal(owner.pose, pinWorld);
  const s0 = curve.closest(pinA);
  const rel = body.pose.theta - owner.pose.theta - (orientation === 'tangent' ? curve.at(s0).phi : 0);
  const bp = { id: ulid(), name: 'Path pin', ...worldToLocal(body.pose, pinWorld) };
  const jointId = ulid();
  const joint: Joint = {
    kind: 'pinOnPath',
    id: jointId,
    bodyA: ownerId,
    bodyB: bodyId,
    purpose: 'sweep',
    pin: bp.id,
    // A plain copy: the caller's object may be a UI proxy, and documents must stay cloneable.
    path:
      'strokeId' in spec.path
        ? { strokeId: spec.path.strokeId, ...(spec.path.reversed ? { reversed: true } : {}) }
        : {
            primitiveIds: [...spec.path.primitiveIds] as [string, ...string[]],
            ...(spec.path.reversed ? { reversed: true } : {}),
          },
    orientation,
    relativeAngle: rel,
  };
  const driver: Driver = {
    id: ulid(),
    jointId,
    coordinate: 'displacement',
    law: { kind: 'linear', start: spec.from, end: spec.to },
    purpose: 'sweep',
  };
  const studyId = ulid();
  const n = doc.studies.filter((x) => x.kind === 'sweep').length + 1;
  const study: Study = {
    id: studyId,
    name: spec.name ?? studyName(doc, n, (k) => clampName(body.name, NAME_MAX, ` along path ${k}`)),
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
        { type: 'replace', items: { bodies: [{ ...body, referencePoints: [...body.referencePoints, bp] }] } },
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
  /**
   * Motions only: each part's rates (ẋ, ẏ, θ̇) per unit of the driven input (per rad or per m),
   * and second derivatives, per sample; null where unsolved. See probes.ts.
   */
  velocities?: (ReadonlyMap<string, Pose2> | null)[];
  accelerations?: (ReadonlyMap<string, Pose2> | null)[];
  /** Per measurement id, one evaluation per sample. */
  probes: Map<string, Evaluated[]>;
  /** Smallest clearance over all clearance probes and solved samples. */
  minClearance: { measurementId: string; index: number; value: number; overlap: boolean } | null;
  /** Measurements that fail their target, with the sample indices where they fail. */
  failures: { measurementId: string; indices: number[] }[];
  /** Where and why sampling stopped early (solver), if it did. */
  /** Where a motion stopped: a short reason, and the solver's full account. */
  stop?: { index: number; text: string; detail?: string };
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

/**
 * Measurements a study reads: a sweep reads the ones chosen when it was set up; a motion reads
 * every measurement in the document (pins added later included).
 */
export function studyMeasurementIds(doc: ProjectDocument, study: Study): string[] {
  return study.kind === 'motion' ? doc.measurements.map((m) => m.id) : study.measurementIds;
}

/** Evaluate a study's measurements at each solved frame (probes, minimum clearance, failures). */
function probe(doc: ProjectDocument, study: Study, r: StudyResult): StudyResult {
  const ids = studyMeasurementIds(doc, study);
  r.probes = new Map(ids.map((id) => [id, []]));
  r.frames.forEach((frame, i) => {
    if (!frame) {
      for (const id of ids)
        r.probes.get(id)!.push({ id, broken: false, reason: 'unsolved sample', scalar: null, status: null });
      return;
    }
    const d = withPoses(doc, frame);
    for (const id of ids) {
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
  if (!ground || !body) return null;
  if (joint.kind === 'pinOnPath') {
    const pin = body.referencePoints.find((p) => p.id === joint.pin);
    if (!pin) return null;
    let curve: PathCurve;
    try {
      curve = new PathCurve(buildPath(doc, joint.path, ground.id));
    } catch (e) {
      if (e instanceof PathError) return null;
      throw e;
    }
    const { c, phi } = curve.at(value);
    const at = bodyPointToWorld(ground.pose, c[0], c[1]);
    const theta = ground.pose.theta + joint.relativeAngle + (joint.orientation === 'tangent' ? phi : 0);
    const cs = Math.cos(theta);
    const sn = Math.sin(theta);
    return { x: at.x - (cs * pin.x - sn * pin.y), y: at.y - (sn * pin.x + cs * pin.y), theta };
  }
  if (joint.kind !== 'prismatic' && joint.kind !== 'revolute') return null;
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
  if (!first)
    return emptyResult(
      studyId,
      doc.model.drivers.some((d) => d.id === study.driverIds[0])
        ? 'Its drive is on a layer that is not in the mechanism (Layers: put that layer or option back in).'
        : 'Its driver or joint was deleted.',
    );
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
      ...ratesPerInput(info.bodyIds, codes, n, r.qd, r.qdd, ins.rates[build.drivers.indexOf(first)]),
      codes,
      valid: codes.map((c) => c === SAMPLE_VALID),
      solverMessage: r.status.message,
    };
    delete result.message;
    if (r.stoppedAt !== null) {
      // A short reason in terms of the drawing; the solver's full account stays one tap away.
      const hint = await stopHint(
        solver,
        info.handle,
        info.initialPose,
        build,
        doc,
        joint,
        r.stoppedAt === 0 ? ins.coords[0] : undefined,
        r.stoppedAt > 0 ? ins.coords[r.stoppedAt - 1] : undefined,
      );
      result.stop = {
        index: r.stoppedAt,
        text: stopHeadline(r.status.message, hint, r.stoppedAt, codes.length, joint, doc, ins.coords),
        detail: hint.text ? `${r.status.message} ${hint.text}` : r.status.message,
      };
    }
    return probe(doc, study, result);
  } finally {
    void solver.unload(info.handle).catch(() => undefined);
  }
}

/**
 * The solver's rates are per unit of the study parameter s; divide by du/ds of the driven input
 * (a linear law, so d²u/ds² = 0) to get them per radian or per metre of that input.
 */
function ratesPerInput(
  bodyIds: readonly string[],
  codes: number[],
  n: number,
  qd: Float64Array | undefined,
  qdd: Float64Array | undefined,
  duds: number | undefined,
): Pick<StudyResult, 'velocities' | 'accelerations'> {
  if (!qd || !qdd || !duds) return {};
  const scaled = (q: Float64Array, k: number, f: number) => {
    const m = posesFromQ(bodyIds, q, k * n);
    for (const [id, p] of m) m.set(id, { x: p.x * f, y: p.y * f, theta: p.theta * f });
    return m;
  };
  return {
    velocities: codes.map((c, k) => (c === SAMPLE_UNSOLVED ? null : scaled(qd, k, 1 / duds))),
    accelerations: codes.map((c, k) => (c === SAMPLE_UNSOLVED ? null : scaled(qdd, k, 1 / (duds * duds)))),
  };
}

/** A locked linkage cannot move; three links pinned in a triangle is the usual cause. */
export const LOCKED_HINT =
  'Three links pinned in a triangle are rigid; a linkage that moves needs four: base, crank, coupler and rocker.';

/** Why a motion stopped: the joints lock the parts, or (at the first pose) its start is out of reach. */
async function stopHint(
  solver: SolverApi,
  handle: Parameters<SolverApi['dof']>[0],
  q: Float64Array,
  build: ReturnType<typeof buildSolverModel>,
  doc: ProjectDocument,
  joint: Joint,
  start: number | undefined,
  reached: number | undefined,
): Promise<{ locked: boolean; text: string }> {
  try {
    const dof = await solver.dof(handle, q);
    if (dof.numericalMobility < build.drivers.length)
      return {
        locked: true,
        text:
          dof.numericalMobility === 0
            ? `Nothing here can move: the joints hold the parts in place (0 degrees of freedom), so the driven joint cannot turn. ${LOCKED_HINT}`
            : `The joints leave ${dof.numericalMobility} free motion${dof.numericalMobility > 1 ? 's' : ''} but ${build.drivers.length} joints are driven: remove a drive.`,
      };
  } catch {
    /* fall back to the start-position hint */
  }
  const show = coordinateText(joint, doc);
  // Part way: the linkage reached its limit position (it cannot follow further), say where.
  if (reached !== undefined)
    return {
      locked: false,
      text: `The driven joint got as far as ${show(reached)}: this linkage cannot follow further that way, so set the motion's range within what it reaches.`,
    };
  const now = jointCoordinate(doc, joint);
  if (now === null || start === undefined) return { locked: false, text: '' };
  return {
    locked: false,
    text: `The motion starts at ${show(start)} but the joint is at ${show(now)} now, and the mechanism may not reach the start: try starting the motion at ${show(now)}.`,
  };
}

const coordinateText = (joint: Joint, doc: ProjectDocument) => (v: number) =>
  joint.kind === 'revolute' ? `${((v * 180) / Math.PI).toFixed(1)}°` : formatLength(v, doc.units);

/**
 * One short line for a motion that stopped (owner feedback, G3): it locks, can't reach, or leaves
 * a joint's range, and where. The full account is in `detail`.
 */
function stopHeadline(
  solverText: string,
  hint: { locked: boolean },
  stoppedAt: number,
  steps: number,
  joint: Joint,
  doc: ProjectDocument,
  coords: readonly number[],
): string {
  const show = coordinateText(joint, doc);
  if (hint.locked) return 'Locked: nothing in this mechanism can move.';
  if (stoppedAt === 0) return `Can't reach the start of the range (${show(coords[0]!)}).`;
  const at = `step ${stoppedAt} of ${steps} (${show(coords[stoppedAt - 1]!)})`;
  if (/singular position/.test(solverText)) return `Locks at ${at}: the links line up there.`;
  if (/range limit/.test(solverText)) return `Stops at ${at}: a joint leaves its range.`;
  return `Can't reach past ${at}.`;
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
