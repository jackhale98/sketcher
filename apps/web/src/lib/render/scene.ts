/**
 * Canvas 2D drawing for the M0 solver check (renderer layer, plan §7.1). Pure drawing: takes
 * solved poses and the view; contains no solver maths. The full scene graph and spatial index
 * arrive with the M1 sketch engine, informed by the rendering spike (ADR-005).
 */

import {
  bodyPointToWorld,
  lengthToScreen,
  worldToScreen,
  type SolverJoint,
  type SolverModel,
  type ViewTransform,
} from '@mechsketch/app-core';

/** The two points a joint connects (body A's, body B's), for drawing; gears and ropes have none. */
function anchors(
  j: SolverJoint,
): { a: [number, number]; b: [number, number]; bodyA: string; bodyB: string } | null {
  if (j.kind === 'rope') return null;
  const ends = points(j);
  return ends && { ...ends, bodyA: j.bodyA, bodyB: j.bodyB };
}

function points(
  j: Exclude<SolverJoint, { kind: 'rope' }>,
): { a: [number, number]; b: [number, number] } | null {
  switch (j.kind) {
    case 'revolute':
    case 'prismatic':
    case 'fixed':
      return { a: j.pointA, b: j.pointB };
    case 'pinInSlot':
      return { a: j.slotStart, b: j.pin };
    case 'pinOnPath': {
      const s = j.path.segments[0]!;
      const start: [number, number] =
        s.kind === 'line'
          ? s.a
          : s.kind === 'cubic'
            ? s.p0
            : [s.center[0] + s.radius * Math.cos(s.start), s.center[1] + s.radius * Math.sin(s.start)];
      return { a: start, b: j.pin };
    }
    case 'gear':
    case 'rackPinion':
      return null;
  }
}

export interface SceneStyle {
  ink: string;
  ink3: string;
  paper: string;
  accent: string;
  gridMinor: string;
  gridMajor: string;
}

export function readStyle(el: Element): SceneStyle {
  const cs = getComputedStyle(el);
  const v = (name: string) => cs.getPropertyValue(name).trim();
  return {
    ink: v('--ink'),
    ink3: v('--ink-3'),
    paper: v('--paper'),
    accent: v('--accent'),
    gridMinor: v('--grid-minor'),
    gridMajor: v('--grid-major'),
  };
}

interface WorldPoint {
  x: number;
  y: number;
}

const toWorld = (pose: { x: number; y: number; theta: number }, p: [number, number]): WorldPoint =>
  bodyPointToWorld(pose, p[0], p[1]);

/** Pick a 1-2-5 grid spacing (m) whose on-screen size is at least `minPx`. */
export function gridSpacing(view: ViewTransform, minPx = 22): number {
  const k = lengthToScreen(view, 1);
  let step = 1e-4;
  const seq = [1, 2, 5];
  for (let exp = -4; exp < 4; exp++) {
    for (const m of seq) {
      step = m * 10 ** exp;
      if (step * k >= minPx) return step;
    }
  }
  return step;
}

function drawGrid(ctx: CanvasRenderingContext2D, view: ViewTransform, dpr: number, st: SceneStyle) {
  const step = gridSpacing(view);
  const k = lengthToScreen(view, 1);
  const halfW = view.width / 2 / k;
  const halfH = view.height / 2 / k;
  const x0 = Math.floor((view.centerX - halfW) / step) * step;
  const y0 = Math.floor((view.centerY - halfH) / step) * step;
  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.lineWidth = 1;
  const majorEvery = 5;
  for (let i = 0, x = x0; x <= view.centerX + halfW; i++, x = x0 + i * step) {
    const sx = Math.round(worldToScreen(view, x, 0).x) + 0.5;
    ctx.strokeStyle = Math.round(x / step) % majorEvery === 0 ? st.gridMajor : st.gridMinor;
    ctx.beginPath();
    ctx.moveTo(sx, 0);
    ctx.lineTo(sx, view.height);
    ctx.stroke();
  }
  for (let i = 0, y = y0; y <= view.centerY + halfH; i++, y = y0 + i * step) {
    const sy = Math.round(worldToScreen(view, 0, y).y) + 0.5;
    ctx.strokeStyle = Math.round(y / step) % majorEvery === 0 ? st.gridMajor : st.gridMinor;
    ctx.beginPath();
    ctx.moveTo(0, sy);
    ctx.lineTo(view.width, sy);
    ctx.stroke();
  }
  ctx.restore();
}

export interface MechanismFrame {
  model: SolverModel;
  /** Body ids in q order. */
  bodyIds: string[];
  q: Float64Array;
  /** Driven joint id, highlighted with the accent. */
  drivenJointId?: string;
  /** Draw links dashed (non-converged result shown as last good pose). */
  stale?: boolean;
}

/** Draw the mechanism. Line widths and symbol sizes are in CSS px, independent of zoom. */
export function drawMechanism(
  ctx: CanvasRenderingContext2D,
  view: ViewTransform,
  dpr: number,
  st: SceneStyle,
  f: MechanismFrame,
): void {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  drawGrid(ctx, view, dpr, st);

  const groundPose = { x: 0, y: 0, theta: 0, ...f.model.ground.pose };
  const poses = new Map<string, { x: number; y: number; theta: number }>();
  poses.set(f.model.ground.id, groundPose);
  f.bodyIds.forEach((id, i) => poses.set(id, { x: f.q[3 * i]!, y: f.q[3 * i + 1]!, theta: f.q[3 * i + 2]! }));

  // Joint points per body (local), to draw each moving body as the polygon through its joints.
  const bodyPoints = new Map<string, [number, number][]>();
  const add = (b: string, p: [number, number]) => {
    const list = bodyPoints.get(b) ?? [];
    if (!list.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 1e-12)) list.push(p);
    bodyPoints.set(b, list);
  };
  for (const j of f.model.joints) {
    const a = anchors(j);
    if (!a) continue;
    add(a.bodyA, a.a);
    add(a.bodyB, a.b);
  }

  const toScreen = (w: WorldPoint) => worldToScreen(view, w.x, w.y);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Ground: baseline and hatching under each ground pivot.
  const groundPts = bodyPoints.get(f.model.ground.id) ?? [];
  ctx.strokeStyle = st.ink;
  for (const p of groundPts) {
    const s = toScreen(toWorld(groundPose, p));
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(s.x - 18, s.y + 12);
    ctx.lineTo(s.x + 18, s.y + 12);
    ctx.moveTo(s.x, s.y);
    ctx.lineTo(s.x - 9, s.y + 12);
    ctx.moveTo(s.x, s.y);
    ctx.lineTo(s.x + 9, s.y + 12);
    ctx.stroke();
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    for (let i = -16; i <= 16; i += 6) {
      ctx.moveTo(s.x + i, s.y + 12);
      ctx.lineTo(s.x + i - 5, s.y + 19);
    }
    ctx.stroke();
  }

  // Links.
  ctx.lineWidth = 4;
  ctx.strokeStyle = st.ink;
  ctx.setLineDash(f.stale ? [6, 6] : []);
  for (const id of f.bodyIds) {
    const pts = (bodyPoints.get(id) ?? []).map((p) => toScreen(toWorld(poses.get(id)!, p)));
    if (pts.length < 2) continue;
    ctx.beginPath();
    pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    if (pts.length > 2) ctx.closePath();
    ctx.stroke();
  }
  ctx.setLineDash([]);

  // Joints: open circles at body A's point.
  for (const j of f.model.joints) {
    const a = anchors(j);
    if (!a) continue;
    const s = toScreen(toWorld(poses.get(a.bodyA)!, a.a));
    const driven = j.id === f.drivenJointId;
    if (driven) {
      ctx.strokeStyle = st.accent;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(s.x, s.y, 15, -0.25 * Math.PI, 0.9 * Math.PI, true);
      ctx.stroke();
      // Arrow head (counter-clockwise drive).
      const a = 0.9 * Math.PI;
      const hx = s.x + 15 * Math.cos(a);
      const hy = s.y + 15 * Math.sin(a);
      ctx.beginPath();
      ctx.moveTo(hx, hy);
      ctx.lineTo(hx + 6, hy - 1);
      ctx.moveTo(hx, hy);
      ctx.lineTo(hx + 1, hy - 6);
      ctx.stroke();
    }
    ctx.fillStyle = st.paper;
    ctx.strokeStyle = st.ink;
    ctx.lineWidth = 2.25;
    ctx.beginPath();
    ctx.arc(s.x, s.y, 6, 0, 2 * Math.PI);
    ctx.fill();
    ctx.stroke();
  }
}

/** World-space bounding box of all joint points over the given poses, for framing. */
export function jointBounds(frames: { model: SolverModel; bodyIds: string[]; q: ArrayLike<number> }[]) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const f of frames) {
    const ground = { x: 0, y: 0, theta: 0, ...f.model.ground.pose };
    const pose = (id: string) => {
      if (id === f.model.ground.id) return ground;
      const i = f.bodyIds.indexOf(id);
      return { x: f.q[3 * i]!, y: f.q[3 * i + 1]!, theta: f.q[3 * i + 2]! };
    };
    for (const j of f.model.joints) {
      const a = anchors(j);
      if (!a) continue;
      for (const w of [toWorld(pose(a.bodyA), a.a), toWorld(pose(a.bodyB), a.b)]) {
        minX = Math.min(minX, w.x);
        minY = Math.min(minY, w.y);
        maxX = Math.max(maxX, w.x);
        maxY = Math.max(maxY, w.y);
      }
    }
  }
  return { minX, minY, maxX, maxY };
}

/** Size a canvas's backing store for its CSS size and the device pixel ratio. */
export function sizeCanvas(canvas: HTMLCanvasElement, cssW: number, cssH: number, dpr: number) {
  const w = Math.max(1, Math.round(cssW * dpr));
  const h = Math.max(1, Math.round(cssH * dpr));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
}
