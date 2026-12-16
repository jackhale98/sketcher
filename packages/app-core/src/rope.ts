/**
 * Ropes (block and tackle, cable drives): a rope runs from a start stop, around pulleys, to an
 * end stop, always taut over frictionless pulleys. Its length along the route stays fixed: the
 * solver's rope equation (crates/kinematics-core constraints.rs) uses the same geometry as here.
 *
 * A stop is a circle (radius 0 for an anchor point) on a part, passed counter-clockwise (`ccw`,
 * the centre on the rope's left as it travels from the start) or clockwise. An end may wind on
 * a drum: turning the drum's part winds rope on or off.
 *
 * A moving block that nothing but ropes holds is free to swing: the rope fixes only how far it
 * moves along the pull. `freeRopeBodies` finds those; `guideAlongRopeCommand` adds a straight
 * guide in the pull direction and a slider on it.
 */
import type { Joint, Primitive, ProjectDocument, RopeStop } from '@mechsketch/schema';
import { bodyById, jointBodies } from './bodies.ts';
import { applyCommand, type Command } from './commands.ts';
import { bodyPointToWorld, type Point } from './coords.ts';
import { ulid } from './ids.ts';
import { JointError, sliderJointCommand, type JointResult } from './joints.ts';

type RopeJoint = Extract<Joint, { kind: 'rope' }>;

/** A stop in world terms. */
export interface RopeStopWorld {
  centre: Point;
  radius: number;
  /** +1 counter-clockwise, −1 clockwise. */
  sigma: number;
  drum: boolean;
}

export interface RopeRun {
  from: Point;
  to: Point;
  /** Unit direction of travel. */
  u: Point;
  length: number;
  phi: number;
}

export interface RopeArc {
  centre: Point;
  radius: number;
  /** Polar angle where the arc starts and its signed sweep (+ counter-clockwise), radians. */
  start: number;
  sweep: number;
}

export interface RopeShape {
  runs: RopeRun[];
  /** Wraps on the pulleys, and a short lead onto each drum. */
  arcs: RopeArc[];
  /** Straight runs plus wraps on pulleys (drums excluded): the length at authoring. */
  length: number;
}

const TAU = 2 * Math.PI;
const wrap2pi = (x: number) => ((x % TAU) + TAU) % TAU;

/** Runs and wraps of a route; null if two neighbouring stops leave no straight run. */
export function ropeShape(stops: RopeStopWorld[]): RopeShape | null {
  if (stops.length < 2) return null;
  const runs: RopeRun[] = [];
  for (let s = 0; s + 1 < stops.length; s++) {
    const a = stops[s]!;
    const b = stops[s + 1]!;
    const dx = b.centre.x - a.centre.x;
    const dy = b.centre.y - a.centre.y;
    const D = Math.hypot(dx, dy);
    const delta = b.sigma * b.radius - a.sigma * a.radius;
    if (!(D > Math.abs(delta) + 1e-12)) return null;
    const length = Math.sqrt(D * D - delta * delta);
    const phi = Math.atan2(dy, dx) - Math.asin(delta / D);
    const u = { x: Math.cos(phi), y: Math.sin(phi) };
    // Tangent points: the centre sits ρ to the rope's left.
    const off = (st: RopeStopWorld) => ({
      x: st.centre.x + st.sigma * st.radius * u.y,
      y: st.centre.y - st.sigma * st.radius * u.x,
    });
    runs.push({ from: off(a), to: off(b), u, length, phi });
  }
  const arcs: RopeArc[] = [];
  let length = runs.reduce((t, r) => t + r.length, 0);
  for (let k = 1; k + 1 < stops.length; k++) {
    const st = stops[k]!;
    if (!(st.radius > 0)) continue;
    const wrap = wrap2pi(st.sigma * (runs[k]!.phi - runs[k - 1]!.phi));
    length += st.radius * wrap;
    arcs.push({
      centre: st.centre,
      radius: st.radius,
      start: runs[k - 1]!.phi - (st.sigma * Math.PI) / 2,
      sweep: st.sigma * wrap,
    });
  }
  const lead = Math.PI / 2;
  const last = stops[stops.length - 1]!;
  if (last.drum) {
    const phi = runs[runs.length - 1]!.phi;
    arcs.push({
      centre: last.centre,
      radius: last.radius,
      start: phi - (last.sigma * Math.PI) / 2,
      sweep: last.sigma * lead,
    });
  }
  const first = stops[0]!;
  if (first.drum) {
    const end = runs[0]!.phi - (first.sigma * Math.PI) / 2;
    arcs.push({
      centre: first.centre,
      radius: first.radius,
      start: end - first.sigma * lead,
      sweep: first.sigma * lead,
    });
  }
  return { runs, arcs, length };
}

/** A rope joint's stops in world terms, at the document's poses (or the given ones). */
export function ropeStopsWorld(
  doc: ProjectDocument,
  j: RopeJoint,
  poses?: ReadonlyMap<string, { x: number; y: number; theta: number }>,
): RopeStopWorld[] | null {
  const out: RopeStopWorld[] = [];
  for (const s of j.stops) {
    const pose = poses?.get(s.body) ?? bodyById(doc, s.body)?.pose;
    if (!pose) return null;
    out.push({
      centre: bodyPointToWorld(pose, s.center.x, s.center.y),
      radius: s.radius,
      sigma: s.side === 'cw' ? -1 : 1,
      drum: !!s.drum,
    });
  }
  return out;
}

/** A stop as tapped: on `body`, centred at world `centre`. */
export interface RopeStopSpec {
  body: string;
  centre: Point;
  radius: number;
  side: 'ccw' | 'cw';
  primitiveId?: string;
  drum?: boolean;
}

/**
 * Which way the rope passes a circle, from where it was tapped: tapped right of the line from
 * the previous stop to its centre means the rope passes on the right, so the centre is on the
 * rope's left (counter-clockwise).
 */
export function sideFromTap(previous: Point, centre: Point, tap: Point): 'ccw' | 'cw' {
  const cross =
    (centre.x - previous.x) * (tap.y - previous.y) - (centre.y - previous.y) * (tap.x - previous.x);
  return cross < 0 ? 'ccw' : 'cw';
}

/** For a start drum the side comes from the next stop: the rope leaves from the tapped side. */
export function startDrumSide(centre: Point, next: Point, tap: Point): 'ccw' | 'cw' {
  const cross = (next.x - centre.x) * (tap.y - centre.y) - (next.y - centre.y) * (tap.x - centre.x);
  return cross < 0 ? 'ccw' : 'cw';
}

/** Create a rope through `stops` (in order). Its length is the route's length as drawn. */
export function ropeCommand(doc: ProjectDocument, stops: RopeStopSpec[]): JointResult {
  if (stops.length < 2) throw new JointError('A rope needs a start and an end.');
  stops.forEach((s, k) => {
    if (s.drum && k !== 0 && k !== stops.length - 1)
      throw new JointError('Only an end of a rope can wind on a drum.');
    if (s.drum && !(s.radius > 0)) throw new JointError('A drum must be a circle.');
  });
  const ground = doc.model.groundBodyId;
  if (stops.every((s) => s.body === ground))
    throw new JointError('Every stop is on the ground: the rope would move nothing.');
  const world: RopeStopWorld[] = stops.map((s) => ({
    centre: s.centre,
    radius: s.radius,
    sigma: s.side === 'cw' ? -1 : 1,
    drum: !!s.drum,
  }));
  const shape = ropeShape(world);
  if (!shape) throw new JointError('Two stops are too close for the rope to run straight between them.');
  const g = bodyById(doc, ground)!;
  const docStops: RopeStop[] = stops.map((s, k) => {
    const b = bodyById(doc, s.body);
    if (!b) throw new JointError('That part no longer exists.');
    const c = Math.cos(b.pose.theta);
    const sn = Math.sin(b.pose.theta);
    const dx = s.centre.x - b.pose.x;
    const dy = s.centre.y - b.pose.y;
    const stop: RopeStop = {
      body: s.body,
      center: { x: c * dx + sn * dy, y: -sn * dx + c * dy },
      radius: s.radius,
      side: s.side,
      ...(s.primitiveId ? { primitiveId: s.primitiveId } : {}),
    };
    if (s.drum) {
      const run = k === 0 ? shape.runs[0]! : shape.runs[shape.runs.length - 1]!;
      stop.drum = { theta0: b.pose.theta - g.pose.theta, phi0: run.phi - g.pose.theta };
    }
    return stop;
  });
  const joint: Joint = {
    kind: 'rope',
    id: ulid(),
    bodyA: docStops[0]!.body,
    bodyB: docStops[docStops.length - 1]!.body,
    purpose: 'mechanism',
    stops: docStops as [RopeStop, RopeStop, ...RopeStop[]],
    length: shape.length,
  };
  return { jointId: joint.id, command: { type: 'add', joints: [joint] } };
}

/** The rope's length as drawn now (to compare with its fixed length). */
export function ropeLengthNow(doc: ProjectDocument, j: RopeJoint): number | null {
  const w = ropeStopsWorld(doc, j);
  const shape = w && ropeShape(w);
  return shape ? shape.length : null;
}

/**
 * Parts on the rope that only ropes hold (no pin, slider, weld or other joint), so they are
 * free to swing: the rope fixes only how far they move along the pull. Drums are excluded
 * (a drum turns on its own axle).
 */
export function freeRopeBodies(doc: ProjectDocument, jointId: string): string[] {
  const j = doc.model.joints.find((x) => x.id === jointId);
  if (!j || j.kind !== 'rope') return [];
  const ground = doc.model.groundBodyId;
  return [
    ...new Set(
      j.stops
        .filter((s) => !s.drum && s.body !== ground)
        .map((s) => s.body)
        .filter((b) =>
          doc.model.joints.every(
            (o) => o.kind === 'rope' || o.purpose !== 'mechanism' || !jointBodies(o).includes(b),
          ),
        ),
    ),
  ];
}

/** Direction the rope pulls a part's stop: the sum of the runs leaving it (unit), or null. */
export function ropePull(
  doc: ProjectDocument,
  jointId: string,
  bodyId: string,
): { at: Point; dir: Point } | null {
  const j = doc.model.joints.find((x) => x.id === jointId);
  if (!j || j.kind !== 'rope') return null;
  const w = ropeStopsWorld(doc, j);
  const shape = w && ropeShape(w);
  if (!w || !shape) return null;
  let x = 0;
  let y = 0;
  let at: Point | null = null;
  j.stops.forEach((s, k) => {
    if (s.body !== bodyId) return;
    at ??= w[k]!.centre;
    // The rope pulls back along the run in and forward along the run out.
    if (k > 0) ((x -= shape.runs[k - 1]!.u.x), (y -= shape.runs[k - 1]!.u.y));
    if (k < shape.runs.length) ((x += shape.runs[k]!.u.x), (y += shape.runs[k]!.u.y));
  });
  const n = Math.hypot(x, y);
  return at && n > 1e-9 ? { at, dir: { x: x / n, y: y / n } } : null;
}

/**
 * "Guide along the rope": a straight guide on the ground through the part's stop, in the
 * direction the rope pulls it, and a slider on it. One undo step.
 */
export function guideAlongRopeCommand(doc: ProjectDocument, jointId: string, bodyId: string): JointResult {
  const pull = ropePull(doc, jointId, bodyId);
  if (!pull) throw new JointError('The rope does not pull that part one way (its runs cancel out).');
  const j = doc.model.joints.find((x) => x.id === jointId) as RopeJoint;
  const reach = Math.max(...j.stops.map((s) => s.radius), 0.005) * 4;
  const g = bodyById(doc, doc.model.groundBodyId)!;
  const toGround = (p: Point) => {
    const c = Math.cos(g.pose.theta);
    const sn = Math.sin(g.pose.theta);
    const dx = p.x - g.pose.x;
    const dy = p.y - g.pose.y;
    return { x: c * dx + sn * dy, y: -sn * dx + c * dy };
  };
  const line: Primitive = {
    kind: 'segment',
    id: ulid(),
    start: toGround({ x: pull.at.x - pull.dir.x * reach, y: pull.at.y - pull.dir.y * reach }),
    end: toGround({ x: pull.at.x + pull.dir.x * reach, y: pull.at.y + pull.dir.y * reach }),
  };
  const add: Command = { type: 'add', primitives: [line] };
  const slider = sliderJointCommand(applyCommand(doc, add).doc, { slider: bodyId, guideId: line.id });
  return { jointId: slider.jointId, command: { type: 'batch', commands: [add, slider.command] } };
}
