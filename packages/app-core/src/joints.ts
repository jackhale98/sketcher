/**
 * Joint authoring (plan §5.4, M4): commands that add mechanism joints between parts.
 *
 * Every joint is created *assembled*: its points are chosen so its equations hold at the current
 * poses, so adding a joint never moves anything. Loose geometry (not grouped into a part) is
 * ground. Each command adds the reference points it needs to the bodies and the joint, in one
 * undo step.
 */

import type { Body, Joint, PathRef, Primitive, ProjectDocument } from '@mechsketch/schema';
import { bodyById, jointBodies, partPivot, worldToLocal } from './bodies.ts';
import type { Command } from './commands.ts';
import { bodyPointToWorld, type Point } from './coords.ts';
import { ulid } from './ids.ts';
import { bodyLayer, planes, samePlane } from './layers.ts';
import { buildPath, PathCurve, PathError, pathOwner } from './path.ts';

export class JointError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'JointError';
  }
}

export type JointMode =
  | 'pin'
  | 'weld'
  | 'ground'
  | 'slider'
  | 'slot'
  | 'curved'
  | 'cam'
  | 'gear'
  | 'belt'
  | 'crossed'
  | 'rack'
  | 'rope';

export const JOINT_MODES: readonly { mode: JointMode; label: string; steps: string[] }[] = [
  { mode: 'pin', label: 'Pin', steps: ['Tap where two parts pin together (or a part and the ground)'] },
  {
    mode: 'weld',
    label: 'Weld',
    steps: [
      'Tap where two parts join rigidly (or a part and the ground), or the centre of gears stacked on one shaft',
    ],
  },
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
    mode: 'cam',
    label: 'Cam',
    steps: [
      'Tap the follower where it touches the cam (its tip or roller centre)',
      "Tap the cam's edge: a closed curve, circle or stroke on the turning part",
    ],
  },
  {
    mode: 'gear',
    label: 'Gears',
    steps: ["Tap the first gear's pitch circle", "Tap the second gear's pitch circle"],
  },
  {
    mode: 'belt',
    label: 'Belt',
    steps: ['Tap the first pulley (a circle)', 'Tap the second pulley: they turn the same way'],
  },
  {
    mode: 'crossed',
    label: 'Crossed belt',
    steps: ['Tap the first pulley (a circle)', 'Tap the second pulley: they turn opposite ways'],
  },
  {
    mode: 'rack',
    label: 'Rack',
    steps: ["Tap the pinion's pitch circle", "Tap the rack's pitch line (a straight line on another part)"],
  },
  {
    mode: 'rope',
    label: 'Rope',
    steps: [
      'Tap where the rope starts: a point on a part or the ground, or a drum (a circle)',
      'Tap each pulley on the side the rope passes; tap a point to tie the end there',
    ],
  },
];

export type JointFamily = 'pin' | 'ground' | 'slide' | 'cam' | 'drive' | 'rope';

/** The joint picker's six families; each family's first mode is the one picked with it. */
export const JOINT_FAMILIES: readonly {
  family: JointFamily;
  label: string;
  blurb: string;
  modes: readonly JointMode[];
}[] = [
  {
    family: 'pin',
    label: 'Pin',
    blurb: 'Two parts turn about one point, or weld them rigidly.',
    modes: ['pin', 'weld'],
  },
  { family: 'ground', label: 'Ground', blurb: 'Fix a part so it never moves: the frame.', modes: ['ground'] },
  {
    family: 'slide',
    label: 'Slide',
    blurb: 'Along a line, a straight slot or a drawn curve.',
    modes: ['slider', 'slot', 'curved'],
  },
  {
    family: 'cam',
    label: 'Cam',
    blurb: 'Tap the follower, then the cam. Offers a straight guide.',
    modes: ['cam'],
  },
  {
    family: 'drive',
    label: 'Drive',
    blurb: 'Gears, belts and racks: tap two circles, or a circle and a line.',
    modes: ['gear', 'belt', 'crossed', 'rack'],
  },
  { family: 'rope', label: 'Rope', blurb: 'Over pulleys: block and tackle, cable drives.', modes: ['rope'] },
];

export function jointFamilyOf(mode: JointMode): (typeof JOINT_FAMILIES)[number] {
  return JOINT_FAMILIES.find((f) => f.modes.includes(mode))!;
}

/** Which step of the mode's taps a prompt is (1-based), or null when it is not one of them. */
export function jointStep(mode: JointMode, prompt: string): { step: number; of: number } | null {
  const steps = JOINT_MODES.find((m) => m.mode === mode)?.steps ?? [];
  const i = steps.indexOf(prompt);
  return i < 0 ? null : { step: i + 1, of: steps.length };
}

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

/** A pitch circle on its own part, in world terms. */
function wheel(
  doc: ProjectDocument,
  circleId: string,
  what: string,
): { id: string; r: number; centre: Point } {
  const c = doc.sketch.primitives.find((p) => p.id === circleId);
  if (!c || c.kind !== 'circle')
    throw new JointError(`Tap each ${what} (a circle drawn with the Circle tool).`);
  if (!c.ownerBodyId) throw new JointError(`Group each ${what} into its own part first (Make part).`);
  const o = body(doc, c.ownerBodyId);
  return { id: c.ownerBodyId, r: c.radius, centre: bodyPointToWorld(o.pose, c.center.x, c.center.y) };
}

/**
 * Is a part pinned to the ground by a mechanism pin, itself or through parts welded to it (a
 * gear welded on another gear's shaft turns on that gear's axle)?
 */
function pinnedToGround(doc: ProjectDocument, id: string): boolean {
  const g = doc.model.groundBodyId;
  const group = new Set([id]);
  for (let grew = true; grew;) {
    grew = false;
    for (const j of doc.model.joints) {
      if (j.kind !== 'fixed' || j.purpose !== 'mechanism' || [j.bodyA, j.bodyB].includes(g)) continue;
      const [a, b] = [j.bodyA, j.bodyB];
      if (group.has(a) !== group.has(b)) {
        group.add(a);
        group.add(b);
        grew = true;
      }
    }
  }
  return doc.model.joints.some(
    (j) =>
      j.kind === 'revolute' &&
      j.purpose === 'mechanism' &&
      [j.bodyA, j.bodyB].includes(g) &&
      [j.bodyA, j.bodyB].some((x) => group.has(x)),
  );
}

/** Wheels, racks and pulleys must share a plane to mesh (layers with depth, ADR-016). */
function onePlane(doc: ProjectDocument, a: string, b: string, what: string): void {
  if (samePlane(doc, a, b)) return;
  const at = (id: string) => {
    const l = bodyLayer(doc, id);
    const p = l ? planes(doc).get(l.id) : undefined;
    return l && p
      ? `${l.name} at ${(p.z0 * 1000).toFixed(1)}–${(p.z1 * 1000).toFixed(1)} mm`
      : 'another plane';
  };
  throw new JointError(
    `These ${what} are on planes that don't meet (${at(a)}; ${at(b)}). Put them on one layer, or weld a ${what === 'gears' ? 'gear' : 'wheel'} on the same shaft on the other layer.`,
  );
}

/** Axle pins (to ground, at each wheel's centre) for the wheels not pinned yet. */
function axlePins(doc: ProjectDocument, wheels: { id: string; centre: Point }[], name: string) {
  const g = doc.model.groundBodyId;
  const pins = wheels.filter(
    (c, i) => !pinnedToGround(doc, c.id) && wheels.findIndex((w) => w.id === c.id) === i,
  );
  const { ids, command } = withPoints(
    doc,
    pins.flatMap((c) => [
      { bodyId: g, at: c.centre, name },
      { bodyId: c.id, at: c.centre, name },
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
  return { command, joints };
}

/**
 * Belt or chain between two pulleys, each a circle on its own part (ADR-014). Open: both turn
 * the same way; crossed: opposite ways. Speeds are in inverse ratio to the radii. Pulleys not yet
 * pinned to the ground are pinned at their centres in the same step (MVP: fixed axes).
 */
export function beltJointCommand(
  doc: ProjectDocument,
  spec: { circleA: string; circleB: string; crossed: boolean; style?: 'belt' | 'chain' },
): JointResult {
  const a = wheel(doc, spec.circleA, 'pulley');
  const b = wheel(doc, spec.circleB, 'pulley');
  distinct(a.id, b.id);
  onePlane(doc, a.id, b.id, 'pulleys');
  const d = Math.hypot(b.centre.x - a.centre.x, b.centre.y - a.centre.y);
  const need = spec.crossed ? a.r + b.r : Math.abs(a.r - b.r);
  if (d <= need)
    throw new JointError(
      spec.crossed
        ? 'A crossed belt needs the pulleys apart, not overlapping.'
        : 'An open belt needs one pulley outside the other.',
    );
  const ground = body(doc, doc.model.groundBodyId);
  const { command, joints } = axlePins(doc, [a, b], 'Pulley axle');
  joints.push({
    kind: 'belt',
    id: ulid(),
    bodyA: a.id,
    bodyB: b.id,
    purpose: 'mechanism',
    radiusA: a.r,
    radiusB: b.r,
    crossed: spec.crossed,
    ...(spec.style ? { style: spec.style } : {}),
    thetaA0: body(doc, a.id).pose.theta - ground.pose.theta,
    thetaB0: body(doc, b.id).pose.theta - ground.pose.theta,
  });
  return finish(command, joints);
}

/**
 * Rack and pinion (ADR-014): the pinion is a pitch circle on its own part, the rack a straight
 * pitch line on another part, touching the circle. The pinion is pinned to the ground at its
 * centre and the rack set sliding on the ground along its line, if they are not already, in the
 * same step. Turning the pinion by Δθ moves the rack r·Δθ.
 */
export function rackJointCommand(
  doc: ProjectDocument,
  spec: { circle: string; rackLine: string },
): JointResult {
  const p = wheel(doc, spec.circle, 'pinion');
  const line = doc.sketch.primitives.find((x) => x.id === spec.rackLine);
  if (!line || line.kind !== 'segment') throw new JointError("Tap the rack's pitch line (a straight line).");
  if (!line.ownerBodyId) throw new JointError('Make the rack a part first (Make part), so it can slide.');
  const rack = line.ownerBodyId;
  distinct(p.id, rack);
  onePlane(doc, p.id, rack, 'rack and pinion');
  const { a, b } = segmentWorld(doc, line);
  const foot = project(p.centre, a, b).at;
  const gap = Math.hypot(foot.x - p.centre.x, foot.y - p.centre.y);
  // The rack's line sets the pitch radius: where it is drawn is where it meshes. Drawn by hand it
  // rarely touches the circle exactly, so anything reasonably close is taken as meant.
  if (gap < 0.5 * p.r || gap > 1.5 * p.r)
    throw new JointError(
      `The rack's line is ${(gap * 1000).toFixed(1)} mm from the pinion's centre; draw it near the pinion's circle (radius ${(p.r * 1000).toFixed(1)} mm).`,
    );
  const g = doc.model.groundBodyId;
  const ground = body(doc, g);
  const R = body(doc, rack);
  const sliding = doc.model.joints.some(
    (j) =>
      j.kind === 'prismatic' &&
      j.purpose === 'mechanism' &&
      [j.bodyA, j.bodyB].includes(g) &&
      [j.bodyA, j.bodyB].includes(rack),
  );
  const axle = !pinnedToGround(doc, p.id);
  const { ids, command } = withPoints(doc, [
    ...(axle
      ? [
          { bodyId: g, at: p.centre, name: 'Pinion axle' },
          { bodyId: p.id, at: p.centre, name: 'Pinion axle' },
        ]
      : []),
    ...(sliding
      ? []
      : [
          { bodyId: g, at: foot, name: 'Rack guide' },
          { bodyId: rack, at: foot, name: 'Rack guide' },
        ]),
  ]);
  const joints: Joint[] = [];
  let k = 0;
  if (axle)
    joints.push({
      kind: 'revolute',
      id: ulid(),
      bodyA: g,
      bodyB: p.id,
      purpose: 'mechanism',
      pointA: ids[k++]!,
      pointB: ids[k++]!,
    });
  const lineAngle = Math.atan2(b.y - a.y, b.x - a.x);
  if (!sliding)
    joints.push({
      kind: 'prismatic',
      id: ulid(),
      bodyA: g,
      bodyB: rack,
      purpose: 'mechanism',
      pointA: ids[k++]!,
      pointB: ids[k++]!,
      axisAngle: lineAngle - ground.pose.theta,
    });
  // The pitch point moves at r·ω along the tangent: for a counter-clockwise turn, n rotated +90°.
  const nx = gap > 0 ? (foot.x - p.centre.x) / gap : Math.sin(lineAngle);
  const ny = gap > 0 ? (foot.y - p.centre.y) / gap : -Math.cos(lineAngle);
  joints.push({
    kind: 'rackPinion',
    id: ulid(),
    bodyA: p.id,
    bodyB: rack,
    purpose: 'mechanism',
    radius: gap,
    axisAngle: Math.atan2(nx, -ny) - ground.pose.theta,
    thetaA0: body(doc, p.id).pose.theta - ground.pose.theta,
    originB0: worldToLocal(ground.pose, { x: R.pose.x, y: R.pose.y }),
  });
  return finish(command, joints);
}

/**
 * Gear pair from two pitch circles, each on its own part. Circles that touch from outside mesh
 * externally; one inside the other, internally. A gear part not yet pinned to the ground is
 * pinned at its circle's centre in the same step (MVP: fixed axes).
 */
/** How far from touching (share of the centre distance needed) two gear circles may be drawn. */
export const GEAR_SNAP = 0.25;

export function gearJointCommand(
  doc: ProjectDocument,
  spec: { circleA: string; circleB: string },
): JointResult {
  const ga = wheel(doc, spec.circleA, "gear's pitch circle");
  const gb = wheel(doc, spec.circleB, "gear's pitch circle");
  distinct(ga.id, gb.id);
  onePlane(doc, ga.id, gb.id, 'gears');
  const d = Math.hypot(gb.centre.x - ga.centre.x, gb.centre.y - ga.centre.y);
  // Hand-drawn circles rarely touch exactly: within GEAR_SNAP of touching, the pitch radii are
  // scaled to the centre distance, keeping the drawn ratio (the ratio is what the gears do).
  const outside = Math.abs(d - (ga.r + gb.r)) / (ga.r + gb.r);
  const inside =
    Math.abs(ga.r - gb.r) > 0 ? Math.abs(d - Math.abs(ga.r - gb.r)) / Math.abs(ga.r - gb.r) : Infinity;
  const mesh =
    outside <= GEAR_SNAP && outside <= inside ? 'external' : inside <= GEAR_SNAP ? 'internal' : null;
  if (mesh) {
    const k = mesh === 'external' ? d / (ga.r + gb.r) : d / Math.abs(ga.r - gb.r);
    ga.r *= k;
    gb.r *= k;
  }
  if (!mesh)
    throw new JointError(
      `The pitch circles do not touch (centres ${(d * 1000).toFixed(1)} mm apart; they need ${((ga.r + gb.r) * 1000).toFixed(1)} mm to mesh outside, or ${(Math.abs(ga.r - gb.r) * 1000).toFixed(1)} mm inside).`,
    );
  const ground = body(doc, doc.model.groundBodyId);
  const { command, joints } = axlePins(doc, [ga, gb], 'Gear axle');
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
  return doc.model.joints.filter((j) => j.purpose === 'mechanism' && jointBodies(j).includes(bodyId));
}

/** A short human name for a joint ("Pin to Ground", "Slider on Part 2"). */
export function jointLabel(doc: ProjectDocument, j: Joint, from: string): string {
  if (j.kind === 'rope') {
    const pulleys = j.stops.filter((s, k) => k > 0 && k < j.stops.length - 1 && s.radius > 0).length;
    const drum = j.stops.some((s) => s.drum);
    return `${drum ? 'Cable' : 'Rope'} over ${pulleys} ${pulleys === 1 ? 'pulley' : 'pulleys'}${drum ? ' to a drum' : ''}`;
  }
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
    case 'belt':
      return `${j.style === 'chain' ? 'Chain' : j.crossed ? 'Crossed belt' : 'Belt'} to ${name}`;
    case 'rackPinion':
      return j.bodyA === from ? `Pinion for rack ${name}` : `Rack on pinion ${name}`;
  }
}

/**
 * Labels for a list of joints as seen from a part, by joint id. Joints that would read the same
 * (two pins in slots on the ground) are numbered in list order; the others stay as they are.
 */
export function jointLabels(
  doc: ProjectDocument,
  joints: readonly Joint[],
  from: string,
): Map<string, string> {
  const labels = joints.map((j) => jointLabel(doc, j, from));
  const total = new Map<string, number>();
  for (const l of labels) total.set(l, (total.get(l) ?? 0) + 1);
  const taken = new Set(labels.filter((l) => total.get(l) === 1));
  const next = new Map<string, number>();
  const out = new Map<string, string>();
  joints.forEach((j, i) => {
    const l = labels[i]!;
    if (total.get(l) === 1) {
      out.set(j.id, l);
      return;
    }
    // A part may itself be called "ground 1".
    let n = (next.get(l) ?? 0) + 1;
    while (taken.has(`${l} ${n}`)) n++;
    next.set(l, n);
    taken.add(`${l} ${n}`);
    out.set(j.id, `${l} ${n}`);
  });
  return out;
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
  if (j.kind === 'fixed' || j.kind === 'gear' || j.kind === 'belt' || j.kind === 'rackPinion')
    throw new JointError('This joint has no coordinate to limit.');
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

/**
 * The other kinds a joint can become in place, keeping its parts and points: a pin and a weld,
 * an open and a crossed belt. Others are made afresh with the Joint tool.
 */
export function jointSwitches(j: Joint): JointMode[] {
  switch (j.kind) {
    case 'revolute':
      return ['weld'];
    case 'fixed':
      return ['pin'];
    case 'belt':
      return [j.crossed ? 'belt' : 'crossed'];
    default:
      return [];
  }
}

/**
 * Turn a joint into another kind of the same family, from where the parts are now (one undoable
 * replace; the joint keeps its id, so drivers and motions that use it stay).
 */
export function switchJointCommand(doc: ProjectDocument, jointId: string, to: JointMode): Command {
  const j = doc.model.joints.find((x) => x.id === jointId);
  if (!j) throw new JointError('That joint was deleted.');
  if (!jointSwitches(j).includes(to)) throw new JointError('That joint cannot become that kind.');
  const A = body(doc, j.bodyA);
  const B = body(doc, j.bodyB);
  const ground = body(doc, doc.model.groundBodyId);
  let next: Joint;
  if (to === 'weld' && doc.model.drivers.some((d) => d.jointId === j.id))
    throw new JointError('This pin is driven, and a weld cannot turn. Stop driving it first.');
  if (j.kind === 'revolute' || j.kind === 'fixed') {
    // A weld has no range, so a pin's limits go with it.
    const common = {
      id: j.id,
      bodyA: j.bodyA,
      bodyB: j.bodyB,
      purpose: j.purpose,
      pointA: j.pointA,
      pointB: j.pointB,
    };
    next =
      to === 'weld'
        ? { ...common, kind: 'fixed', relativeAngle: B.pose.theta - A.pose.theta }
        : { ...common, kind: 'revolute' };
  } else if (j.kind === 'belt') {
    // Turning the other way from here: the belt's zero angles move to where the pulleys are now.
    next = {
      ...j,
      crossed: to === 'crossed',
      thetaA0: A.pose.theta - ground.pose.theta,
      thetaB0: B.pose.theta - ground.pose.theta,
    };
  } else throw new JointError('That joint cannot become that kind.');
  return { type: 'replace', items: { joints: [next] } };
}
