/**
 * Joint authoring (plan §5.4, M4): commands that add mechanism joints between parts.
 *
 * Every joint is created *assembled*: its points are chosen so its equations hold at the current
 * poses, so adding a joint never moves anything. Loose geometry (not grouped into a part) is
 * ground. Each command adds the reference points it needs to the bodies and the joint, in one
 * undo step.
 */

import type { Body, Joint, PathRef, Primitive, ProjectDocument } from '@mechsketch/schema';
import { bodyById, partPivot, worldToLocal } from './bodies.ts';
import type { Command } from './commands.ts';
import { bodyPointToWorld, type Point } from './coords.ts';
import { ulid } from './ids.ts';
import { buildPath, PathCurve, PathError, pathOwner } from './path.ts';

export class JointError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'JointError';
  }
}

export type JointMode = 'pin' | 'weld' | 'ground' | 'slider' | 'slot' | 'curved' | 'gear';

export const JOINT_MODES: readonly { mode: JointMode; label: string; steps: string[] }[] = [
  { mode: 'pin', label: 'Pin', steps: ['Tap where two parts pin together (or a part and the ground)'] },
  { mode: 'weld', label: 'Weld', steps: ['Tap where two parts join rigidly (or a part and the ground)'] },
  {
    mode: 'ground',
    label: 'Ground',
    steps: ['Tap the part that stays still (the frame or base link) to fix it to the ground'],
  },
  {
    mode: 'slider',
    label: 'Slider',
    steps: ['Tap the part that slides', 'Tap the straight line it slides along'],
  },
  {
    mode: 'slot',
    label: 'Pin in slot',
    steps: ['Tap the pin on the moving part', 'Tap the straight slot it runs in'],
  },
  {
    mode: 'curved',
    label: 'Curved slot',
    steps: [
      'Tap the pin on the moving part',
      'Tap the slot: a line, arc, circle or stroke on another part or the ground',
    ],
  },
  {
    mode: 'gear',
    label: 'Gears',
    steps: ["Tap the first gear's pitch circle", "Tap the second gear's pitch circle"],
  },
];

export interface JointResult {
  command: Command;
  jointId: string;
}

/** Which body owns a primitive (ground for loose geometry). */
export function bodyOfGeometry(doc: ProjectDocument, p: { ownerBodyId?: string }): string {
  return p.ownerBodyId ?? doc.model.groundBodyId;
}

function body(doc: ProjectDocument, id: string): Body {
  const b = bodyById(doc, id);
  if (!b) throw new JointError('That part no longer exists.');
  return b;
}

/** Add reference points (world positions) to bodies; returns their ids and the replace command. */
function withPoints(
  doc: ProjectDocument,
  points: { bodyId: string; at: Point; name: string }[],
): { ids: string[]; command: Command } {
  const changed = new Map<string, Body>();
  const ids = points.map(({ bodyId, at, name }) => {
    const b = changed.get(bodyId) ?? body(doc, bodyId);
    const id = ulid();
    changed.set(bodyId, {
      ...b,
      referencePoints: [...b.referencePoints, { id, name, ...worldToLocal(b.pose, at) }],
    });
    return id;
  });
  return { ids, command: { type: 'replace', items: { bodies: [...changed.values()] } } };
}

function finish(prep: Command, joints: Joint[]): JointResult {
  return {
    jointId: joints[joints.length - 1]!.id,
    command: { type: 'batch', commands: [prep, { type: 'add', joints }] },
  };
}

function distinct(a: string, b: string): void {
  if (a === b) throw new JointError('A joint needs two different parts.');
}

/** Pin (revolute) or weld (fixed) bodies a and b together at world point `at`. */
export function pinJointCommand(
  doc: ProjectDocument,
  spec: { kind: 'revolute' | 'fixed'; a: string; b: string; at: Point },
): JointResult {
  distinct(spec.a, spec.b);
  const A = body(doc, spec.a);
  const B = body(doc, spec.b);
  const name = spec.kind === 'revolute' ? 'Pin' : 'Weld';
  const { ids, command } = withPoints(doc, [
    { bodyId: A.id, at: spec.at, name },
    { bodyId: B.id, at: spec.at, name },
  ]);
  const common = {
    id: ulid(),
    bodyA: A.id,
    bodyB: B.id,
    purpose: 'mechanism' as const,
    pointA: ids[0]!,
    pointB: ids[1]!,
  };
  const joint: Joint =
    spec.kind === 'revolute'
      ? { kind: 'revolute', ...common }
      : { kind: 'fixed', ...common, relativeAngle: B.pose.theta - A.pose.theta };
  return finish(command, [joint]);
}

/** Fix a part to the ground where it is (a weld at its pivot). */
export function groundPartCommand(doc: ProjectDocument, bodyId: string): JointResult {
  const g = doc.model.groundBodyId;
  if (bodyId === g) throw new JointError('That is the ground already.');
  if (
    doc.model.joints.some(
      (j) =>
        j.kind === 'fixed' &&
        j.purpose === 'mechanism' &&
        [j.bodyA, j.bodyB].includes(g) &&
        [j.bodyA, j.bodyB].includes(bodyId),
    )
  )
    throw new JointError('This part is already fixed to the ground.');
  return pinJointCommand(doc, { kind: 'fixed', a: g, b: bodyId, at: partPivot(doc, bodyId) });
}

function segmentWorld(doc: ProjectDocument, p: Primitive): { a: Point; b: Point } {
  if (p.kind !== 'segment') throw new JointError('Tap a straight line made with the Line tool.');
  if (!p.ownerBodyId) return { a: p.start, b: p.end };
  const o = body(doc, p.ownerBodyId);
  return {
    a: bodyPointToWorld(o.pose, p.start.x, p.start.y),
    b: bodyPointToWorld(o.pose, p.end.x, p.end.y),
  };
}

function project(p: Point, a: Point, b: Point): { at: Point; t: number } {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  if (!(l2 > 0)) throw new JointError('That line has no length.');
  const t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2;
  return { at: { x: a.x + t * dx, y: a.y + t * dy }, t };
}

/**
 * Slider (prismatic): `slider` slides along a straight line (on the ground or another part). The
 * joint point is where the slider's pivot projects onto the line, on both bodies, so it starts
 * assembled; the relative angle is kept.
 */
export function sliderJointCommand(
  doc: ProjectDocument,
  spec: { slider: string; guideId: string },
): JointResult {
  const guide = doc.sketch.primitives.find((p) => p.id === spec.guideId);
  if (!guide) throw new JointError('That line no longer exists.');
  const a = bodyOfGeometry(doc, guide);
  distinct(a, spec.slider);
  const A = body(doc, a);
  const line = segmentWorld(doc, guide);
  const at = project(partPivot(doc, spec.slider), line.a, line.b).at;
  const { ids, command } = withPoints(doc, [
    { bodyId: a, at, name: 'Slider' },
    { bodyId: spec.slider, at, name: 'Slider' },
  ]);
  const joint: Joint = {
    kind: 'prismatic',
    id: ulid(),
    bodyA: a,
    bodyB: spec.slider,
    purpose: 'mechanism',
    pointA: ids[0]!,
    pointB: ids[1]!,
    axisAngle: Math.atan2(line.b.y - line.a.y, line.b.x - line.a.x) - A.pose.theta,
  };
  return finish(command, [joint]);
}

/**
 * Pin in slot: a pin on `pinBody` at `at` runs in a straight slot (a line on another part or on
 * the ground). The pin is placed where `at` projects onto the slot, so it starts assembled; the
 * slot's ends are its travel limits.
 */
export function slotJointCommand(
  doc: ProjectDocument,
  spec: { pinBody: string; at: Point; slotId: string },
): JointResult {
  const slot = doc.sketch.primitives.find((p) => p.id === spec.slotId);
  if (!slot) throw new JointError('That line no longer exists.');
  const a = bodyOfGeometry(doc, slot);
  distinct(a, spec.pinBody);
  const line = segmentWorld(doc, slot);
  const { at, t } = project(spec.at, line.a, line.b);
  if (t < -1e-9 || t > 1 + 1e-9) throw new JointError('The pin must lie along the slot, between its ends.');
  const { ids, command } = withPoints(doc, [
    { bodyId: a, at: line.a, name: 'Slot start' },
    { bodyId: a, at: line.b, name: 'Slot end' },
    { bodyId: spec.pinBody, at, name: 'Pin' },
  ]);
  const joint: Joint = {
    kind: 'pinInSlot',
    id: ulid(),
    bodyA: a,
    bodyB: spec.pinBody,
    purpose: 'mechanism',
    slotStart: ids[0]!,
    slotEnd: ids[1]!,
    pin: ids[2]!,
  };
  return finish(command, [joint]);
}

/**
 * Pin in a curved slot (path joint, orientation 'free', ADR-013): a pin on `pinBody` runs in drawn
 * geometry on another part or the ground and turns freely in it. The pin is placed at the point
 * of the slot nearest `at`, so the joint starts assembled.
 */
export function curvedSlotJointCommand(
  doc: ProjectDocument,
  spec: { pinBody: string; at: Point; path: PathRef },
): JointResult {
  const a = pathOwner(doc, spec.path);
  if (!a) throw new JointError('The slot geometry was deleted.');
  distinct(a, spec.pinBody);
  const A = body(doc, a);
  let curve: PathCurve;
  try {
    curve = new PathCurve(buildPath(doc, spec.path, a));
  } catch (e) {
    if (e instanceof PathError) throw new JointError(e.message);
    throw e;
  }
  const local = worldToLocal(A.pose, spec.at);
  const c = curve.at(curve.closest(local)).c;
  const at = bodyPointToWorld(A.pose, c[0], c[1]);
  const { ids, command } = withPoints(doc, [{ bodyId: spec.pinBody, at, name: 'Pin' }]);
  const path: PathRef =
    'strokeId' in spec.path
      ? { strokeId: spec.path.strokeId, ...(spec.path.reversed ? { reversed: true } : {}) }
      : {
          primitiveIds: [...spec.path.primitiveIds] as [string, ...string[]],
          ...(spec.path.reversed ? { reversed: true } : {}),
        };
  const joint: Joint = {
    kind: 'pinOnPath',
    id: ulid(),
    bodyA: a,
    bodyB: spec.pinBody,
    purpose: 'mechanism',
    pin: ids[0]!,
    path,
    orientation: 'free',
    relativeAngle: 0,
  };
  return finish(command, [joint]);
}

/** Relative tolerance for deciding that two pitch circles touch. */
const MESH_TOL = 0.05;

/**
 * Gear pair from two pitch circles, each on its own part. Circles that touch from outside mesh
 * externally; one inside the other, internally. A gear part not yet pinned to the ground is
 * pinned at its circle's centre in the same step (MVP: fixed axes).
 */
export function gearJointCommand(
  doc: ProjectDocument,
  spec: { circleA: string; circleB: string },
): JointResult {
  const circles = [spec.circleA, spec.circleB].map((id) => {
    const c = doc.sketch.primitives.find((p) => p.id === id);
    if (!c || c.kind !== 'circle')
      throw new JointError("Tap each gear's pitch circle (a circle drawn with the Circle tool).");
    if (!c.ownerBodyId) throw new JointError('Group each gear into its own part first (Make part).');
    const o = body(doc, c.ownerBodyId);
    return { id: c.ownerBodyId, r: c.radius, centre: bodyPointToWorld(o.pose, c.center.x, c.center.y) };
  });
  const [ga, gb] = circles as [(typeof circles)[0], (typeof circles)[0]];
  distinct(ga.id, gb.id);
  const d = Math.hypot(gb.centre.x - ga.centre.x, gb.centre.y - ga.centre.y);
  const tol = MESH_TOL * Math.min(ga.r, gb.r);
  const mesh =
    Math.abs(d - (ga.r + gb.r)) <= tol
      ? 'external'
      : Math.abs(d - Math.abs(ga.r - gb.r)) <= tol
        ? 'internal'
        : null;
  if (!mesh)
    throw new JointError(
      `The pitch circles do not touch (centres ${(d * 1000).toFixed(1)} mm apart; they need ${((ga.r + gb.r) * 1000).toFixed(1)} mm to mesh outside, or ${(Math.abs(ga.r - gb.r) * 1000).toFixed(1)} mm inside).`,
    );
  const g = doc.model.groundBodyId;
  const ground = body(doc, g);
  const pinned = (id: string) =>
    doc.model.joints.some(
      (j) =>
        j.kind === 'revolute' &&
        j.purpose === 'mechanism' &&
        [j.bodyA, j.bodyB].includes(g) &&
        [j.bodyA, j.bodyB].includes(id),
    );
  const pins = circles.filter((c) => !pinned(c.id));
  const { ids, command } = withPoints(
    doc,
    pins.flatMap((c) => [
      { bodyId: g, at: c.centre, name: 'Gear axle' },
      { bodyId: c.id, at: c.centre, name: 'Gear axle' },
    ]),
  );
  const joints: Joint[] = pins.map((c, i) => ({
    kind: 'revolute',
    id: ulid(),
    bodyA: g,
    bodyB: c.id,
    purpose: 'mechanism',
    pointA: ids[2 * i]!,
    pointB: ids[2 * i + 1]!,
  }));
  joints.push({
    kind: 'gear',
    id: ulid(),
    bodyA: ga.id,
    bodyB: gb.id,
    purpose: 'mechanism',
    radiusA: ga.r,
    radiusB: gb.r,
    mesh,
    thetaA0: body(doc, ga.id).pose.theta - ground.pose.theta,
    thetaB0: body(doc, gb.id).pose.theta - ground.pose.theta,
  });
  return finish(command, joints);
}

/** Mechanism joints touching a part, for the inspector. */
export function mechanismJointsOf(doc: ProjectDocument, bodyId: string): Joint[] {
  return doc.model.joints.filter(
    (j) => j.purpose === 'mechanism' && (j.bodyA === bodyId || j.bodyB === bodyId),
  );
}

/** A short human name for a joint ("Pin to Ground", "Slider on Part 2"). */
export function jointLabel(doc: ProjectDocument, j: Joint, from: string): string {
  const other = j.bodyA === from ? j.bodyB : j.bodyA;
  const name = other === doc.model.groundBodyId ? 'ground' : (bodyById(doc, other)?.name ?? 'a part');
  switch (j.kind) {
    case 'revolute':
      return `Pin to ${name}`;
    case 'fixed':
      return `Weld to ${name}`;
    case 'prismatic':
      return j.bodyB === from ? `Slides on ${name}` : `Guides ${name}`;
    case 'pinInSlot':
      return j.bodyB === from ? `Pin in slot on ${name}` : `Slot for ${name}`;
    case 'pinOnPath':
      if (j.orientation === 'free')
        return j.bodyB === from ? `Pin in curved slot on ${name}` : `Curved slot for ${name}`;
      return j.bodyB === from ? `Follows a path on ${name}` : `Path for ${name}`;
    case 'gear':
      return `Gear mesh with ${name}`;
  }
}

/**
 * Set or clear a joint's range limits (radians for pins, metres along the axis/slot/path). Limits
 * are checked after every solve and reported, never solved as equations (plan §9.3).
 */
export function jointLimitsCommand(
  doc: ProjectDocument,
  jointId: string,
  limits: { min?: number; max?: number } | null,
): Command {
  const j = doc.model.joints.find((x) => x.id === jointId);
  if (!j) throw new JointError('That joint no longer exists.');
  if (j.kind === 'fixed' || j.kind === 'gear') throw new JointError('This joint has no coordinate to limit.');
  const min = limits?.min;
  const max = limits?.max;
  if ((min !== undefined && !Number.isFinite(min)) || (max !== undefined && !Number.isFinite(max)))
    throw new JointError('Limits must be numbers.');
  if (min !== undefined && max !== undefined && min >= max)
    throw new JointError('The lower limit must be below the upper one.');
  const { limits: _old, ...rest } = j;
  const next: Joint =
    min === undefined && max === undefined
      ? (rest as Joint)
      : ({
          ...rest,
          limits: { ...(min !== undefined ? { min } : {}), ...(max !== undefined ? { max } : {}) },
        } as Joint);
  // A driven joint's motion follows its range (both ends set): the range is the motion.
  const drivers =
    min !== undefined && max !== undefined
      ? doc.model.drivers
          .filter((d) => d.jointId === j.id && d.purpose === 'mechanism' && d.law.kind === 'linear')
          .map((d) => ({ ...d, law: { kind: 'linear' as const, start: min, end: max } }))
      : [];
  return { type: 'replace', items: { joints: [next], ...(drivers.length ? { drivers } : {}) } };
}
