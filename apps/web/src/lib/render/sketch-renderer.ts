/**
 * Canvas 2D renderer for the sketch (ADR-005): a scene layer (images, grid, ink, primitives,
 * parts, measurements, study ghosts) redrawn on document/view changes, and an overlay layer
 * (tool preview, snap marker) redrawn on every input frame. Paths are cached by immutable
 * object; only entities in view (spatial index) are drawn, except parts being moved or swept,
 * which are drawn from their local geometry at the displayed pose.
 */

import {
  arcBox,
  bodyPointToWorld,
  buildPath,
  formatAngle,
  formatLength,
  isApproximate,
  partBox,
  pxPerMetre,
  PathCurve,
  PathError,
  studyPoseAt,
  worldToDeviceMatrix,
  worldToScreen,
  type Evaluated,
  type Point,
  type SceneIndex,
  type SnapTarget,
  type StudyResult,
  type Suggestion,
  type Show,
  DEFAULT_SHOW,
  NOTE_FONT_PX,
  PARKED_ALPHA,
  bodyLayer,
  NOTE_LABEL_OFFSET,
  noteLabel,
  noteWorld,
  jointBodies,
  ropeShape,
  ropeStopsWorld,
  type ToolPreview,
  type ViewTransform,
} from '@mechsketch/app-core';
import type { Joint, Pose2, Primitive, ProjectDocument, Stroke, UnitSettings } from '@mechsketch/schema';
import { inkOutline } from '@mechsketch/sketch';

export interface Palette {
  paper: string;
  ink: string;
  geom: string;
  accent: string;
  ok: string;
  dim: string;
  muted: string;
  gridMinor: string;
  gridMajor: string;
}

export function readPalette(el: Element): Palette {
  const cs = getComputedStyle(el);
  const v = (n: string, d: string) => cs.getPropertyValue(n).trim() || d;
  return {
    paper: v('--paper', '#f3f0e8'),
    ink: v('--ink-stroke', '#34312c'),
    geom: v('--ink', '#1f1d1a'),
    accent: v('--accent', '#c8452c'),
    ok: v('--ok', '#2f6b4f'),
    dim: v('--dim', '#3d5a80'),
    muted: v('--ink-3', '#7a7468'),
    gridMinor: v('--grid-minor', 'rgba(31,29,26,0.05)'),
    gridMajor: v('--grid-major', 'rgba(31,29,26,0.1)'),
  };
}

const pathCache = new WeakMap<object, Path2D>();

/**
 * E Ink display profile (plan §13.4): no greys. Set at the start of each draw. What is faint on
 * a normal screen (ghosts, parked layers, traces, halos) is drawn at full black as thin, dotted or
 * hollow lines instead, and selection is shown by weight.
 */
let EINK = false;

/**
 * Text on the drawing. Chrome draws text on an opaque canvas with coloured LCD subpixel edges;
 * on E Ink they go through a greyscale filter so the drawing stays without colour.
 */
function drawText(ctx: CanvasRenderingContext2D, s: string, x: number, y: number): void {
  if (!EINK) {
    ctx.fillText(s, x, y);
    return;
  }
  const f = ctx.filter;
  ctx.filter = 'grayscale(1)';
  ctx.fillText(s, x, y);
  ctx.filter = f;
}

function outlinePath(flat: number[]): Path2D {
  const p = new Path2D();
  if (flat.length < 4) return p;
  p.moveTo(flat[0]!, flat[1]!);
  for (let i = 2; i < flat.length; i += 2) p.lineTo(flat[i]!, flat[i + 1]!);
  p.closePath();
  return p;
}

function strokePath(s: Stroke): Path2D {
  let p = pathCache.get(s);
  if (!p) {
    p = outlinePath(inkOutline(s.samples, s.style.width));
    pathCache.set(s, p);
  }
  return p;
}

/** World-space path for curves only (straight lines are drawn in device pixels; see drawEntity). */
function primitivePath(p: Primitive & { kind: 'circle' | 'arc' }): Path2D {
  let path = pathCache.get(p);
  if (path) return path;
  path = new Path2D();
  if (p.kind === 'circle') {
    path.moveTo(p.center.x + p.radius, p.center.y);
    path.arc(p.center.x, p.center.y, p.radius, 0, 2 * Math.PI);
  } else {
    path.arc(p.center.x, p.center.y, p.radius, p.startAngle, p.startAngle + p.sweepAngle, p.sweepAngle < 0);
  }
  pathCache.set(p, path);
  return path;
}

export function gridStep(view: ViewTransform, minPx = 16): number {
  const k = pxPerMetre(view);
  for (let e = -6; e < 6; e++) for (const m of [1, 2, 5]) if (m * 10 ** e * k >= minPx) return m * 10 ** e;
  return 1e6;
}

/** The sheet origin (0, 0) and its axes: positions and coordinates read from here. */
function drawOrigin(ctx: CanvasRenderingContext2D, v: ViewTransform, dpr: number, pal: Palette): void {
  const o = worldToScreen(v, 0, 0);
  if (o.x < -40 || o.y < -40 || o.x > v.width + 40 || o.y > v.height + 40) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.strokeStyle = pal.dim;
  ctx.fillStyle = pal.dim;
  ctx.lineWidth = 1.25;
  const L = 28;
  ctx.beginPath();
  ctx.moveTo(o.x, o.y);
  ctx.lineTo(o.x + L, o.y);
  ctx.moveTo(o.x + L - 5, o.y - 4);
  ctx.lineTo(o.x + L, o.y);
  ctx.lineTo(o.x + L - 5, o.y + 4);
  ctx.moveTo(o.x, o.y);
  ctx.lineTo(o.x, o.y - L);
  ctx.moveTo(o.x - 4, o.y - L + 5);
  ctx.lineTo(o.x, o.y - L);
  ctx.lineTo(o.x + 4, o.y - L + 5);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(o.x, o.y, 2.5, 0, 2 * Math.PI);
  ctx.fill();
  ctx.font = '600 11px ui-monospace, "SF Mono", Menlo, Consolas, monospace';
  ctx.textBaseline = 'middle';
  drawText(ctx, 'x', o.x + L + 4, o.y);
  drawText(ctx, 'y', o.x - 3, o.y - L - 8);
}

function drawGrid(ctx: CanvasRenderingContext2D, v: ViewTransform, dpr: number, pal: Palette): void {
  const step = gridStep(v);
  const k = pxPerMetre(v);
  const halfW = v.width / 2 / k;
  const halfH = v.height / 2 / k;
  const x0 = Math.floor((v.centerX - halfW) / step);
  const x1 = Math.ceil((v.centerX + halfW) / step);
  const y0 = Math.floor((v.centerY - halfH) / step);
  const y1 = Math.ceil((v.centerY + halfH) / step);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (EINK) {
    // Dot-grid paper: a small black dot at each major crossing, no grey lines.
    ctx.fillStyle = pal.geom;
    for (let i = x0; i <= x1; i++) {
      if (i % 5 !== 0) continue;
      const sx = worldToScreen(v, i * step, 0).x;
      for (let j = y0; j <= y1; j++) {
        if (j % 5 !== 0) continue;
        const sy = worldToScreen(v, 0, j * step).y;
        ctx.fillRect(Math.round(sx) - 1, Math.round(sy) - 1, 2, 2);
      }
    }
    return;
  }
  ctx.lineWidth = 1;
  for (const major of [false, true]) {
    ctx.strokeStyle = major ? pal.gridMajor : pal.gridMinor;
    ctx.beginPath();
    for (let i = x0; i <= x1; i++) {
      if ((i % 5 === 0) !== major) continue;
      const sx = Math.round(worldToScreen(v, i * step, 0).x) + 0.5;
      ctx.moveTo(sx, 0);
      ctx.lineTo(sx, v.height);
    }
    for (let j = y0; j <= y1; j++) {
      if ((j % 5 === 0) !== major) continue;
      const sy = Math.round(worldToScreen(v, 0, j * step).y) + 0.5;
      ctx.moveTo(0, sy);
      ctx.lineTo(v.width, sy);
    }
    ctx.stroke();
  }
}

/**
 * Trajectories of pinned point measurements across the open study (e.g. a coupler point): one
 * polyline per point, broken where a sample was not solved (never bridged), with the current
 * sample marked.
 */
function drawPointTraces(
  ctx: CanvasRenderingContext2D,
  st: { result: StudyResult; index: number },
  scr: (p: Point) => Point,
  pal: Palette,
): void {
  ctx.save();
  ctx.strokeStyle = pal.accent;
  ctx.fillStyle = pal.accent;
  ctx.lineWidth = 1.5;
  for (const series of st.result.probes.values()) {
    if (!series.some((e) => e.value?.kind === 'position')) continue;
    if (EINK) ctx.setLineDash([3, 3]);
    else ctx.globalAlpha = 0.6;
    ctx.beginPath();
    let pen = false;
    series.forEach((e) => {
      const v = e.value;
      if (v?.kind !== 'position') {
        pen = false;
        return;
      }
      const q = scr({ x: v.x, y: v.y });
      if (pen) ctx.lineTo(q.x, q.y);
      else ctx.moveTo(q.x, q.y);
      pen = true;
    });
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
    const cur = series[st.index]?.value;
    if (cur?.kind === 'position') {
      const q = scr({ x: cur.x, y: cur.y });
      ctx.beginPath();
      ctx.arc(q.x, q.y, 3.5, 0, 2 * Math.PI);
      ctx.fill();
    }
  }
  ctx.restore();
}

/**
 * Mechanism joint symbols at the displayed poses (study and drag poses included): pin ring, weld
 * square, slider block on its axis, slot or path pin, gear mesh mark; a ground symbol where a
 * joint ties a part to the ground. Sweep joints are temporary and not drawn.
 */
function drawJoints(
  ctx: CanvasRenderingContext2D,
  doc: ProjectDocument,
  scr: (p: Point) => Point,
  pal: Palette,
): void {
  const ground = doc.model.groundBodyId;
  const bodies = new Map(doc.model.bodies.map((b) => [b.id, b]));
  const world = (bodyId: string, pointId: string): Point | null => {
    const b = bodies.get(bodyId);
    const r = b?.referencePoints.find((x) => x.id === pointId);
    return b && r ? bodyPointToWorld(b.pose, r.x, r.y) : null;
  };
  const groundMark = (q: Point) => {
    ctx.beginPath();
    ctx.moveTo(q.x, q.y + 6);
    ctx.lineTo(q.x - 7, q.y + 14);
    ctx.lineTo(q.x + 7, q.y + 14);
    ctx.closePath();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(q.x - 10, q.y + 14);
    ctx.lineTo(q.x + 10, q.y + 14);
    for (let k = -8; k <= 8; k += 4) {
      ctx.moveTo(q.x + k, q.y + 14);
      ctx.lineTo(q.x + k - 4, q.y + 19);
    }
    ctx.stroke();
  };
  const ring = (q: Point, r: number) => {
    ctx.beginPath();
    ctx.arc(q.x, q.y, r, 0, 2 * Math.PI);
    ctx.fill();
    ctx.stroke();
  };
  /** Ticks across an axis at the ends of a displacement range (from `origin` along `ang`). */
  const rangeTicks = (origin: Point, ang: number, lim: { min?: number; max?: number }) => {
    ctx.save();
    ctx.strokeStyle = pal.accent;
    ctx.lineWidth = 2;
    for (const v of [lim.min, lim.max]) {
      if (v === undefined) continue;
      const q = scr({ x: origin.x + v * Math.cos(ang), y: origin.y + v * Math.sin(ang) });
      const n = { x: Math.sin(ang), y: Math.cos(ang) }; // screen normal (y down)
      ctx.beginPath();
      ctx.moveTo(q.x - n.x * 8, q.y - n.y * 8);
      ctx.lineTo(q.x + n.x * 8, q.y + n.y * 8);
      ctx.stroke();
    }
    ctx.restore();
  };
  /**
   * A pin's range: the arc the link (body B, seen from the pin) may sweep, from its current
   * direction shifted by (limit − current coordinate).
   */
  const drawAngleRange = (j: Extract<Joint, { kind: 'revolute' }>, w: Point, q: Point) => {
    const a = bodies.get(j.bodyA);
    const b = bodies.get(j.bodyB);
    if (!a || !b || !j.limits) return;
    const cur = b.pose.theta - a.pose.theta;
    const dir = Math.atan2(b.pose.y - w.y, b.pose.x - w.x);
    const lo = dir + (j.limits.min ?? cur - Math.PI) - cur;
    const hi = dir + (j.limits.max ?? cur + Math.PI) - cur;
    ctx.save();
    ctx.strokeStyle = pal.accent;
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.arc(q.x, q.y, 16, -hi, -lo); // screen angles are mirrored (y down)
    ctx.stroke();
    ctx.setLineDash([]);
    for (const t of [j.limits.min !== undefined ? lo : null, j.limits.max !== undefined ? hi : null]) {
      if (t === null) continue;
      ctx.beginPath();
      ctx.moveTo(q.x + 11 * Math.cos(-t), q.y + 11 * Math.sin(-t));
      ctx.lineTo(q.x + 21 * Math.cos(-t), q.y + 21 * Math.sin(-t));
      ctx.stroke();
    }
    ctx.restore();
  };
  ctx.save();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = pal.ink;
  ctx.fillStyle = pal.paper;
  const axles = new Map<string, Point>();
  for (const j of doc.model.joints) {
    if (j.purpose !== 'mechanism') continue;
    const grounded = j.bodyA === ground || j.bodyB === ground;
    switch (j.kind) {
      case 'revolute':
      case 'fixed': {
        const w = world(j.bodyB, j.pointB);
        if (!w) break;
        const q = scr(w);
        if (grounded) {
          groundMark(q);
          if (j.kind === 'revolute') axles.set(j.bodyA === ground ? j.bodyB : j.bodyA, w);
        }
        if (j.kind === 'revolute') {
          if (j.limits) drawAngleRange(j, w, q);
          ring(q, 5);
        } else {
          ctx.fillStyle = pal.ink;
          ctx.fillRect(q.x - 4, q.y - 4, 8, 8);
          ctx.fillStyle = pal.paper;
        }
        break;
      }
      case 'prismatic': {
        const w = world(j.bodyB, j.pointB);
        const a = bodies.get(j.bodyA);
        if (!w || !a) break;
        const q = scr(w);
        if (j.limits) {
          const pa = world(j.bodyA, j.pointA);
          if (pa) rangeTicks(pa, a.pose.theta + j.axisAngle, j.limits);
        }
        const ang = -(a.pose.theta + j.axisAngle); // screen y points down
        ctx.save();
        ctx.translate(q.x, q.y);
        ctx.rotate(ang);
        ctx.setLineDash([3, 3]);
        ctx.strokeStyle = pal.dim;
        ctx.beginPath();
        ctx.moveTo(-40, 0);
        ctx.lineTo(40, 0);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.strokeStyle = pal.ink;
        ctx.fillRect(-9, -5, 18, 10);
        ctx.strokeRect(-9, -5, 18, 10);
        ctx.restore();
        if (grounded) groundMark({ x: q.x, y: q.y + 2 });
        break;
      }
      case 'pinInSlot':
      case 'pinOnPath': {
        if (j.kind === 'pinInSlot' && j.limits) {
          const s0 = world(j.bodyA, j.slotStart);
          const s1 = world(j.bodyA, j.slotEnd);
          if (s0 && s1) rangeTicks(s0, Math.atan2(s1.y - s0.y, s1.x - s0.x), j.limits);
        }
        const w = world(j.bodyB, j.pin);
        if (!w) break;
        const q = scr(w);
        ring(q, 4);
        ctx.fillStyle = pal.ink;
        ctx.beginPath();
        ctx.arc(q.x, q.y, 1.5, 0, 2 * Math.PI);
        ctx.fill();
        ctx.fillStyle = pal.paper;
        break;
      }
      case 'gear':
      case 'belt':
      case 'rackPinion':
        break;
      case 'rope': {
        // The rope along its route at these poses: straight runs and the wraps on pulleys
        // (a short lead onto a drum); a dot where it is tied.
        const stops = ropeStopsWorld(doc, j);
        const shape = stops && ropeShape(stops);
        if (!stops || !shape) break;
        ctx.save();
        ctx.lineWidth = 2;
        ctx.beginPath();
        for (const r of shape.runs) {
          const a = scr(r.from);
          const b = scr(r.to);
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
        }
        for (const a of shape.arcs) {
          const n = Math.max(4, Math.ceil(Math.abs(a.sweep) / 0.1));
          for (let k = 0; k <= n; k++) {
            const f = a.start + (a.sweep * k) / n;
            const q = scr({ x: a.centre.x + a.radius * Math.cos(f), y: a.centre.y + a.radius * Math.sin(f) });
            if (k === 0) ctx.moveTo(q.x, q.y);
            else ctx.lineTo(q.x, q.y);
          }
        }
        ctx.stroke();
        ctx.fillStyle = pal.ink;
        for (const st of stops)
          if (!(st.radius > 0)) {
            const q = scr(st.centre);
            ctx.beginPath();
            ctx.arc(q.x, q.y, 3.5, 0, 2 * Math.PI);
            ctx.fill();
          }
        ctx.restore();
        break;
      }
    }
  }
  // Belts and chains (ADR-014): the two straight runs between the pulleys, crossing for a
  // crossed belt; a chain is dashed.
  for (const j of doc.model.joints) {
    if (j.kind !== 'belt' || j.purpose !== 'mechanism') continue;
    const ca = axles.get(j.bodyA);
    const cb = axles.get(j.bodyB);
    if (!ca || !cb) continue;
    const d = Math.hypot(cb.x - ca.x, cb.y - ca.y);
    const c = (j.crossed ? j.radiusA + j.radiusB : j.radiusA - j.radiusB) / d;
    if (!(d > 0) || Math.abs(c) >= 1) continue;
    const u = { x: (cb.x - ca.x) / d, y: (cb.y - ca.y) / d };
    const h = Math.sqrt(1 - c * c);
    ctx.save();
    ctx.strokeStyle = pal.ink;
    ctx.lineWidth = 1.6;
    if (j.style === 'chain') ctx.setLineDash([5, 3]);
    ctx.beginPath();
    for (const side of [1, -1]) {
      const n = { x: c * u.x - side * h * u.y, y: c * u.y + side * h * u.x };
      const p1 = scr({ x: ca.x + j.radiusA * n.x, y: ca.y + j.radiusA * n.y });
      const sb = j.crossed ? -1 : 1;
      const p2 = scr({ x: cb.x + sb * j.radiusB * n.x, y: cb.y + sb * j.radiusB * n.y });
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
    }
    ctx.stroke();
    ctx.restore();
  }
  // Rack and pinion: teeth where the pitch line touches the pitch circle.
  for (const j of doc.model.joints) {
    if (j.kind !== 'rackPinion' || j.purpose !== 'mechanism') continue;
    const c = axles.get(j.bodyA);
    if (!c) continue;
    const g = doc.model.bodies.find((b) => b.id === ground)?.pose.theta ?? 0;
    const u = { x: Math.cos(j.axisAngle + g), y: Math.sin(j.axisAngle + g) };
    const n = { x: u.y, y: -u.x }; // from the pinion's centre towards the rack
    const contact = scr({ x: c.x + j.radius * n.x, y: c.y + j.radius * n.y });
    const us = { x: u.x, y: -u.y }; // screen y is down
    const ns = { x: n.x, y: -n.y };
    ctx.beginPath();
    for (let k = -2; k <= 2; k++) {
      const x = contact.x + us.x * k * 6;
      const y = contact.y + us.y * k * 6;
      ctx.moveTo(x - us.x * 3 + ns.x * 3, y - us.y * 3 + ns.y * 3);
      ctx.lineTo(x - ns.x * 3, y - ns.y * 3);
      ctx.lineTo(x + us.x * 3 + ns.x * 3, y + us.y * 3 + ns.y * 3);
    }
    ctx.stroke();
  }
  // Gear mesh marks: where the pitch circles touch, between the two axles.
  for (const j of doc.model.joints) {
    if (j.kind !== 'gear' || j.purpose !== 'mechanism') continue;
    const ca = axles.get(j.bodyA);
    const cb = axles.get(j.bodyB);
    if (!ca || !cb) continue;
    const d = Math.hypot(cb.x - ca.x, cb.y - ca.y);
    if (!(d > 0)) continue;
    const [big, small, rBig] = j.radiusA >= j.radiusB ? [ca, cb, j.radiusA] : [cb, ca, j.radiusB];
    const u = { x: (small.x - big.x) / d, y: (small.y - big.y) / d };
    const contact =
      j.mesh === 'external'
        ? {
            x: ca.x + ((cb.x - ca.x) * j.radiusA) / (j.radiusA + j.radiusB),
            y: ca.y + ((cb.y - ca.y) * j.radiusA) / (j.radiusA + j.radiusB),
          }
        : { x: big.x + u.x * rBig, y: big.y + u.y * rBig };
    const q = scr(contact);
    const qa = scr(ca);
    const qb = scr(cb);
    const n = Math.hypot(qb.x - qa.x, qb.y - qa.y) || 1;
    const t = { x: -(qb.y - qa.y) / n, y: (qb.x - qa.x) / n };
    ctx.beginPath();
    for (const k of [-6, 0, 6]) {
      ctx.moveTo(q.x + t.x * k - ((qb.x - qa.x) / n) * 4, q.y + t.y * k - ((qb.y - qa.y) / n) * 4);
      ctx.lineTo(q.x + t.x * k + ((qb.x - qa.x) / n) * 4, q.y + t.y * k + ((qb.y - qa.y) / n) * 4);
    }
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * A path sweep's path (ADR-013): highlighted, with its start, its direction and where the pin is
 * at the current sample. Nothing is drawn for other studies or when the path cannot be built.
 */
function drawStudyPath(
  ctx: CanvasRenderingContext2D,
  doc: ProjectDocument,
  display: ProjectDocument,
  st: { result: StudyResult; index: number },
  scr: (p: Point) => Point,
  pal: Palette,
): void {
  const study = doc.studies.find((x) => x.id === st.result.studyId);
  const driver = study && doc.model.drivers.find((d) => d.id === study.driverIds[0]);
  const joint = driver && doc.model.joints.find((j) => j.id === driver.jointId);
  if (joint?.kind !== 'pinOnPath') return;
  const owner = display.model.bodies.find((b) => b.id === joint.bodyA);
  if (!owner) return;
  let curve: PathCurve;
  try {
    curve = new PathCurve(buildPath(doc, joint.path, joint.bodyA));
  } catch (e) {
    if (e instanceof PathError) return;
    throw e;
  }
  const at = (c: [number, number]) => scr(bodyPointToWorld(owner.pose, c[0], c[1]));
  const pts = curve.polyline().map(at);
  ctx.save();
  ctx.strokeStyle = pal.accent;
  if (EINK) ctx.setLineDash([6, 4]);
  else ctx.globalAlpha = 0.35;
  ctx.lineWidth = EINK ? 2.5 : 6;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  pts.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)));
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.globalAlpha = 1;
  // Start: a ring. End (open paths): an arrowhead along the path direction.
  const a = pts[0]!;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(a.x, a.y, 5, 0, 2 * Math.PI);
  ctx.stroke();
  if (!curve.path.closed && pts.length > 1) {
    const e = pts[pts.length - 1]!;
    const { phi } = curve.at(curve.total);
    const ang = -(phi + owner.pose.theta); // screen y points down
    ctx.fillStyle = pal.accent;
    ctx.beginPath();
    ctx.moveTo(e.x + 9 * Math.cos(ang), e.y + 9 * Math.sin(ang));
    ctx.lineTo(e.x + 9 * Math.cos(ang + 2.5), e.y + 9 * Math.sin(ang + 2.5));
    ctx.lineTo(e.x + 9 * Math.cos(ang - 2.5), e.y + 9 * Math.sin(ang - 2.5));
    ctx.closePath();
    ctx.fill();
  }
  // The pin at the current sample.
  const s = st.result.coords[st.index];
  if (s !== undefined && st.result.frames[st.index]) {
    const p = at(curve.at(s).c);
    ctx.fillStyle = pal.accent;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 4, 0, 2 * Math.PI);
    ctx.fill();
  }
  ctx.restore();
}

export interface SceneState {
  /** E Ink display profile: black and white only (plan §13.4). */
  eink?: boolean;
  /** Committed document (the index is synced to it). */
  doc: ProjectDocument;
  /** Document as displayed (drag and study poses applied). */
  display: ProjectDocument;
  index: SceneIndex;
  view: ViewTransform;
  dpr: number;
  selection: ReadonlySet<string>;
  hidden: ReadonlySet<string>;
  palette: Palette;
  images: ReadonlyMap<string, HTMLImageElement>;
  evaluated: ReadonlyMap<string, Evaluated>;
  /** Rotate handle and pivot of the single selected part (select tool only). */
  handles: { pivot: Point; rotate: Point; bodyId: string } | null;
  study: { result: StudyResult; index: number } | null;
  /** What the sheet shows (default: everything). */
  show?: Show;
  /** Recognition suggestions (Suggest tool), and the one picked. */
  suggestions?: { list: readonly Suggestion[]; selected: string | null };
}

function setWorld(ctx: CanvasRenderingContext2D, v: ViewTransform, dpr: number): void {
  const [a, b, c, d, e, f] = worldToDeviceMatrix(v, dpr);
  ctx.setTransform(a, b, c, d, e, f);
}

function drawEntity(
  ctx: CanvasRenderingContext2D,
  e: { kind: 'stroke'; value: Stroke } | { kind: 'primitive'; value: Primitive },
  k: number,
  pal0: Palette,
  sel: boolean,
  look?: LayerLook,
): void {
  // A layer's colour replaces the ink and geometry colours (the stroke's own colour is kept in
  // the document); a parked layer is drawn faint.
  const pal = look?.color && !EINK ? { ...pal0, ink: look.color, geom: look.color } : pal0;
  const alpha = look?.alpha ?? 1;
  if (EINK && (alpha < 1 || ctx.globalAlpha < 0.99)) {
    drawFaint(ctx, e, k, pal0, sel);
    return;
  }
  if (alpha !== 1) {
    ctx.save();
    ctx.globalAlpha *= alpha;
    drawEntity(ctx, e, k, pal, sel);
    ctx.restore();
    return;
  }
  if (e.kind === 'stroke') {
    const path = strokePath(e.value);
    if (sel) {
      ctx.strokeStyle = pal.accent;
      if (EINK) {
        // Selected ink is drawn bold.
        ctx.lineWidth = 2.5 / k;
        ctx.stroke(path);
      } else {
        ctx.lineWidth = 3 / k;
        ctx.globalAlpha *= 0.35;
        ctx.stroke(path);
        ctx.globalAlpha /= 0.35;
      }
    }
    ctx.fillStyle = sel ? pal.accent : EINK || pal !== pal0 ? pal.ink : e.value.style.color || pal.ink;
    ctx.fill(path);
    return;
  }
  const p = e.value;
  ctx.strokeStyle = sel ? pal.accent : pal.geom;
  ctx.fillStyle = sel ? pal.accent : pal.geom;
  const width = (EINK ? (sel ? 4 : 2) : sel ? 2.5 : 1.5) / k;
  if (p.kind === 'circle' || p.kind === 'arc') {
    ctx.lineWidth = width;
    ctx.stroke(primitivePath(p));
  }
  // Straight lines, dots and the centre cross are drawn in device pixels. WebKit (iPhone, iPad,
  // Safari) drops single straight segments stroked in metre-sized coordinates under a large
  // transform; the in-progress preview, already in pixels, was unaffected. Curves and ink fills in
  // world units render correctly everywhere, so they stay as they are.
  const M = ctx.getTransform();
  const scale = Math.hypot(M.a, M.b);
  const dev = (x: number, y: number) => ({ x: M.a * x + M.c * y + M.e, y: M.b * x + M.d * y + M.f });
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.lineWidth = width * scale;
  const line = (pts: Point[], closed = false) => {
    ctx.beginPath();
    pts.forEach((q, i) => {
      const d = dev(q.x, q.y);
      if (i) ctx.lineTo(d.x, d.y);
      else ctx.moveTo(d.x, d.y);
    });
    if (closed) ctx.closePath();
    ctx.stroke();
  };
  const dot = (q: Point) => {
    const d = dev(q.x, q.y);
    ctx.beginPath();
    ctx.arc(d.x, d.y, ((sel ? 3 : 2) / k) * scale, 0, 2 * Math.PI);
    ctx.fill();
  };
  if (p.kind === 'segment') {
    line([p.start, p.end]);
    dot(p.start);
    dot(p.end);
  } else if (p.kind === 'polyline') {
    line(p.points, p.closed);
  } else if (p.kind === 'point') {
    dot(p.at);
  } else {
    const cs = 4 / k;
    ctx.lineWidth = (1 / k) * scale;
    const c = p.center;
    line([
      { x: c.x - cs, y: c.y },
      { x: c.x + cs, y: c.y },
    ]);
    line([
      { x: c.x, y: c.y - cs },
      { x: c.x, y: c.y + cs },
    ]);
  }
  ctx.restore();
}

/**
 * E Ink: a faint entity (a study ghost, a parked layer) at full black without grey. Ink is drawn
 * hollow (its outline only); geometry thin and dotted.
 */
function drawFaint(
  ctx: CanvasRenderingContext2D,
  e: { kind: 'stroke'; value: Stroke } | { kind: 'primitive'; value: Primitive },
  k: number,
  pal: Palette,
  sel: boolean,
): void {
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.strokeStyle = sel ? pal.accent : pal.geom;
  ctx.fillStyle = ctx.strokeStyle;
  if (e.kind === 'stroke') {
    ctx.lineWidth = 0.75 / k;
    ctx.stroke(strokePath(e.value));
    ctx.restore();
    return;
  }
  const p = e.value;
  ctx.lineWidth = 1 / k;
  ctx.setLineDash([3 / k, 3 / k]);
  if (p.kind === 'circle' || p.kind === 'arc') ctx.stroke(primitivePath(p));
  else {
    // Straight pieces in device pixels, as drawEntity does (WebKit, see there).
    const M = ctx.getTransform();
    const scale = Math.hypot(M.a, M.b);
    const dev = (q: Point) => ({ x: M.a * q.x + M.c * q.y + M.e, y: M.b * q.x + M.d * q.y + M.f });
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.lineWidth = scale / k;
    ctx.setLineDash([(3 * scale) / k, (3 * scale) / k]);
    const pts =
      p.kind === 'segment'
        ? [p.start, p.end]
        : p.kind === 'polyline'
          ? p.closed
            ? [...p.points, p.points[0]!]
            : p.points
          : [];
    if (p.kind === 'point') {
      const d = dev(p.at);
      ctx.beginPath();
      ctx.arc(d.x, d.y, (1.5 * scale) / k, 0, 2 * Math.PI);
      ctx.fill();
    } else if (pts.length > 1) {
      ctx.beginPath();
      pts.forEach((q, i) => {
        const d = dev(q);
        if (i) ctx.lineTo(d.x, d.y);
        else ctx.moveTo(d.x, d.y);
      });
      ctx.stroke();
    }
  }
  ctx.restore();
}

/** How a drawing layer looks: its colour (or the defaults) and strength. */
interface LayerLook {
  color: string | null;
  alpha: number;
  visible: boolean;
  order: number;
}

function layerLooks(d: ProjectDocument): { of: (layerId: string | undefined) => LayerLook | undefined } {
  const ls = d.layers ?? [];
  const map = new Map(
    ls.map((l, i) => [
      l.id,
      { color: l.color ?? null, alpha: l.inMechanism ? 1 : PARKED_ALPHA, visible: l.visible, order: i },
    ]),
  );
  const first = ls[0]?.id;
  return { of: (id) => (ls.length ? (map.get(id ?? first!) ?? map.get(first!)) : undefined) };
}

/** Draw a part's own (local) geometry at `pose`. */
function drawPartAt(
  ctx: CanvasRenderingContext2D,
  d: ProjectDocument,
  bodyId: string,
  pose: Pose2,
  k: number,
  pal: Palette,
  sel: boolean,
  layers: Show = DEFAULT_SHOW,
): void {
  ctx.save();
  const c = Math.cos(pose.theta);
  const s = Math.sin(pose.theta);
  ctx.transform(c, s, -s, c, pose.x, pose.y);
  const looks = layerLooks(d);
  if (layers.ink)
    for (const value of d.sketch.strokes) {
      const look = looks.of(value.layerId);
      if (value.ownerBodyId === bodyId && look?.visible !== false)
        drawEntity(ctx, { kind: 'stroke', value }, k, pal, sel, look);
    }
  if (layers.geometry)
    for (const value of d.sketch.primitives) {
      const look = looks.of(value.layerId);
      if (value.ownerBodyId === bodyId && look?.visible !== false)
        drawEntity(ctx, { kind: 'primitive', value }, k, pal, sel, look);
    }
  ctx.restore();
}

export function drawScene(ctx: CanvasRenderingContext2D, s: SceneState): number {
  placed = [];
  EINK = !!s.eink;
  const { view: v, dpr, palette: pal, display } = s;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.fillStyle = pal.paper;
  ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);

  const layers = s.show ?? DEFAULT_SHOW;
  // Images under everything.
  for (const u of layers.images ? display.underlays : []) {
    if (u.hidden || u.source.kind !== 'blob') continue;
    const img = s.images.get(u.source.blobId);
    if (!img) continue;
    setWorld(ctx, v, dpr);
    const t = u.transform;
    ctx.translate(t.x, t.y);
    ctx.rotate(t.theta);
    ctx.scale(t.metresPerImagePx, -t.metresPerImagePx);
    ctx.globalAlpha = u.opacity;
    ctx.drawImage(img, 0, 0);
    ctx.globalAlpha = 1;
    if (s.selection.has(u.id)) {
      ctx.strokeStyle = pal.accent;
      ctx.lineWidth = 2 / (t.metresPerImagePx * pxPerMetre(v));
      ctx.setLineDash([6 / (t.metresPerImagePx * pxPerMetre(v))]);
      ctx.strokeRect(0, 0, u.imageSize.width, u.imageSize.height);
      ctx.setLineDash([]);
    }
  }

  drawGrid(ctx, v, dpr, pal);
  drawOrigin(ctx, v, dpr, pal);

  const k = pxPerMetre(v);
  const pad = 8 / k;
  const committedPose = new Map(s.doc.model.bodies.map((b) => [b.id, b.pose]));
  const moved = new Map<string, Pose2>();
  for (const b of display.model.bodies) if (committedPose.get(b.id) !== b.pose) moved.set(b.id, b.pose);
  const selectedParts = new Set(display.model.bodies.filter((b) => s.selection.has(b.id)).map((b) => b.id));

  const looks = layerLooks(display);
  const ids = s.index.visible({
    minX: v.centerX - v.width / 2 / k - pad,
    minY: v.centerY - v.height / 2 / k - pad,
    maxX: v.centerX + v.width / 2 / k + pad,
    maxY: v.centerY + v.height / 2 / k + pad,
  });
  setWorld(ctx, v, dpr);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Study ghosts: every moving part at the neighbouring samples.
  const st = s.study;
  if (st) {
    ctx.globalAlpha = 0.18;
    for (const j of [st.index - 1, st.index + 1]) {
      const frame = st.result.frames[j];
      if (frame) for (const [bodyId, p] of frame) drawPartAt(ctx, display, bodyId, p, k, pal, false, layers);
    }
    ctx.globalAlpha = 1;
  }

  let drawn = 0;
  // Bottom layer first.
  if (display.layers?.length)
    ids.sort((a, b) => (looks.of(s.index.layer(a))?.order ?? 0) - (looks.of(s.index.layer(b))?.order ?? 0));
  for (const id of ids) {
    if (s.hidden.has(id)) continue;
    const owner = s.index.owner(id);
    if (owner && moved.has(owner)) continue;
    const ent = s.index.entity(id);
    if (!ent) continue;
    const sel = s.selection.has(id) || (!!owner && selectedParts.has(owner));
    drawEntity(ctx, ent, k, pal, sel, looks.of(s.index.layer(id)));
    drawn++;
  }
  for (const [bodyId, pose] of moved)
    drawPartAt(ctx, display, bodyId, pose, k, pal, selectedParts.has(bodyId), layers);

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const scr = (p: Point) => worldToScreen(v, p.x, p.y);

  // Trace of the study's primary part; unsolved samples break the line (never interpolated).
  if (st?.result.bodyId) {
    ctx.strokeStyle = pal.dim;
    ctx.lineWidth = 1;
    ctx.setLineDash([2, 4]);
    ctx.beginPath();
    let pen = false;
    for (let i = 0; i < st.result.frames.length; i++) {
      const p = studyPoseAt(st.result, i);
      if (!p) {
        pen = false;
        continue;
      }
      const q = scr(p);
      if (pen) ctx.lineTo(q.x, q.y);
      else ctx.moveTo(q.x, q.y);
      pen = true;
    }
    ctx.stroke();
    ctx.setLineDash([]);
  }

  if (layers.mechanism) {
    if (display.layers?.length) {
      // Joints of parts on hidden layers are not drawn; those of parked layers are drawn faint.
      const lay = new Map(display.model.bodies.map((b) => [b.id, bodyLayer(display, b.id)]));
      const ground = display.model.groundBodyId;
      const state = (id: string) =>
        id === ground ? 'on' : !lay.get(id)?.visible ? 'hidden' : lay.get(id)?.inMechanism ? 'on' : 'parked';
      // Every part a joint touches (each stop of a rope).
      const with_ = (keep: (states: string[]) => boolean) => ({
        ...display,
        model: {
          ...display.model,
          joints: display.model.joints.filter((j) => keep(jointBodies(j).map(state))),
        },
      });
      drawJoints(
        ctx,
        with_((ss) => ss.every((x) => x === 'on')),
        scr,
        pal,
      );
      ctx.save();
      if (EINK) ctx.setLineDash([2, 3]);
      else ctx.globalAlpha = PARKED_ALPHA;
      drawJoints(
        ctx,
        with_((ss) => ss.every((x) => x !== 'hidden') && ss.some((x) => x === 'parked')),
        scr,
        pal,
      );
      ctx.restore();
    } else drawJoints(ctx, display, scr, pal);
  }
  if (st && layers.mechanism) drawStudyPath(ctx, s.doc, display, st, scr, pal);
  if (st) drawPointTraces(ctx, st, scr, pal);

  // Selected parts: dashed bounds.
  for (const id of selectedParts) {
    const b = partBox(display, id);
    if (!(b.minX <= b.maxX)) continue;
    const a = scr({ x: b.minX, y: b.maxY });
    const c = scr({ x: b.maxX, y: b.minY });
    ctx.strokeStyle = pal.accent;
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.strokeRect(a.x - 6.5, a.y - 6.5, c.x - a.x + 13, c.y - a.y + 13);
    ctx.setLineDash([]);
  }
  if (s.handles) {
    const p = scr(s.handles.pivot);
    const r = scr(s.handles.rotate);
    ctx.strokeStyle = pal.accent;
    ctx.fillStyle = pal.paper;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
    ctx.lineTo(r.x, r.y);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(r.x, r.y, 9, 0, 2 * Math.PI);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(r.x, r.y, 4, -Math.PI * 0.9, Math.PI * 0.5);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(p.x - 7, p.y);
    ctx.lineTo(p.x + 7, p.y);
    ctx.moveTo(p.x, p.y - 7);
    ctx.lineTo(p.x, p.y + 7);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(p.x, p.y, 3.5, 0, 2 * Math.PI);
    ctx.stroke();
  }

  if (layers.measurements) drawMeasurements(ctx, s);
  if (layers.measurements) drawNotes(ctx, s);
  if (s.suggestions) drawSuggestions(ctx, s, s.suggestions);

  // Minimum clearance over the study.
  if (st?.result.minClearance) {
    const mc = st.result.minClearance;
    const e = st.result.probes.get(mc.measurementId)?.[mc.index];
    if (e?.value?.kind === 'clearance') {
      const a = scr(e.value.result.a);
      const b = scr(e.value.result.b);
      ctx.strokeStyle = pal.accent;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      for (const q of [a, b]) {
        ctx.beginPath();
        ctx.arc(q.x, q.y, 4, 0, 2 * Math.PI);
        ctx.stroke();
      }
      const text = mc.overlap
        ? 'min: overlap'
        : `min ${formatLength(mc.value, display.units, { approximate: isApproximate(display) })}`;
      label(ctx, text, (a.x + b.x) / 2 + 10, (a.y + b.y) / 2 + 14, pal.accent, pal);
    }
  }
  return drawn;
}

/** Label boxes already drawn this frame, so later labels can step aside instead of overlapping. */
let placed: { x0: number; y0: number; x1: number; y1: number }[] = [];
const LABEL_H = 20;
const NUDGES = [0, 22, -22, 44, -44, 66];

function label(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  color: string,
  pal: Palette,
  center = false,
): void {
  ctx.font = '600 12px ui-monospace, "SF Mono", Menlo, Consolas, monospace';
  const w = ctx.measureText(text).width + 10;
  const x0 = center ? x - w / 2 : x;
  const clash = (yy: number) =>
    placed.some(
      (b) => x0 < b.x1 + 2 && x0 + w > b.x0 - 2 && yy - LABEL_H / 2 < b.y1 + 2 && yy + LABEL_H / 2 > b.y0 - 2,
    );
  const dy = NUDGES.find((n) => !clash(y + n)) ?? 0;
  y += dy;
  placed.push({ x0, y0: y - LABEL_H / 2, x1: x0 + w, y1: y + LABEL_H / 2 });
  ctx.fillStyle = pal.paper;
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(x0, y - LABEL_H / 2, w, LABEL_H, 4);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.textBaseline = 'middle';
  drawText(ctx, text, x0 + 5, y + 0.5);
}

function drawMeasurements(ctx: CanvasRenderingContext2D, s: SceneState): void {
  const { view: v, palette: pal, display } = s;
  const approx = isApproximate(display);
  const L = (m: number) => formatLength(m, display.units, { approximate: approx });
  const scr = (p: Point) => worldToScreen(v, p.x, p.y);
  for (const m of display.measurements) {
    if (m.hidden) continue;
    const e = s.evaluated.get(m.id);
    if (!e?.value) continue;
    const sel = s.selection.has(m.id);
    const color = sel
      ? pal.accent
      : e.status === 'fail'
        ? pal.accent
        : e.status === 'pass'
          ? pal.ok
          : pal.dim;
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = sel ? 2 : 1.25;
    const val = e.value;
    const mark = e.status === 'fail' ? ' ✕' : e.status === 'pass' ? ' ✓' : '';
    switch (val.kind) {
      case 'distance': {
        const a = scr(val.from);
        const b = scr(val.to);
        if (val.toLine) {
          // Extension of the target line to the foot of the perpendicular, dashed.
          const la = scr(val.toLine.a);
          const lb = scr(val.toLine.b);
          const near = Math.hypot(la.x - b.x, la.y - b.y) < Math.hypot(lb.x - b.x, lb.y - b.y) ? la : lb;
          ctx.setLineDash([3, 3]);
          ctx.beginPath();
          ctx.moveTo(near.x, near.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
          ctx.setLineDash([]);
        }
        dimLine(ctx, a, b);
        const nx = -(b.y - a.y);
        const ny = b.x - a.x;
        const nl = Math.hypot(nx, ny) || 1;
        label(
          ctx,
          `${L(val.value)}${mark}`,
          (a.x + b.x) / 2 + (nx / nl) * 14,
          (a.y + b.y) / 2 + (ny / nl) * 14,
          color,
          pal,
          true,
        );
        break;
      }
      case 'delta': {
        const a = scr(val.from);
        const b = scr(val.to);
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
        ctx.setLineDash([]);
        label(ctx, `Δx ${L(val.dx)}`, (a.x + b.x) / 2, a.y + (b.y < a.y ? 14 : -14), color, pal, true);
        label(ctx, `Δy ${L(val.dy)}`, b.x + 8, (a.y + b.y) / 2, color, pal);
        break;
      }
      case 'angle': {
        const c = scr(val.vertex);
        const ra = scr(val.rayA);
        const rb = scr(val.rayB);
        const text = `${formatAngle(val.value, display.units)}${mark}`;
        const onScreen = c.x > -40 && c.y > -40 && c.x < v.width + 40 && c.y < v.height + 40;
        ctx.save();
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        if (val.lines) {
          // Extend each line to where they meet, from its nearer end.
          for (const l of val.lines) {
            const la = scr(l.a);
            const lb = scr(l.b);
            const near = Math.hypot(la.x - c.x, la.y - c.y) < Math.hypot(lb.x - c.x, lb.y - c.y) ? la : lb;
            if (onScreen && Math.hypot(near.x - c.x, near.y - c.y) > 2) {
              ctx.moveTo(near.x, near.y);
              ctx.lineTo(c.x, c.y);
            }
          }
        } else {
          // The arms of a three-point angle.
          ctx.moveTo(ra.x, ra.y);
          ctx.lineTo(c.x, c.y);
          ctx.lineTo(rb.x, rb.y);
        }
        ctx.stroke();
        ctx.restore();
        if (!onScreen && val.lines) {
          // Where the lines meet is off screen: label between the lines, with leaders.
          const mids = val.lines.map((l) => scr({ x: (l.a.x + l.b.x) / 2, y: (l.a.y + l.b.y) / 2 }));
          const mx = (mids[0]!.x + mids[1]!.x) / 2;
          const my = (mids[0]!.y + mids[1]!.y) / 2;
          ctx.save();
          ctx.lineWidth = 1;
          ctx.setLineDash([2, 3]);
          ctx.beginPath();
          for (const q of mids) {
            ctx.moveTo(mx, my);
            ctx.lineTo(q.x, q.y);
          }
          ctx.stroke();
          ctx.restore();
          label(ctx, `∠ ${text}`, mx, my, color, pal, true);
          break;
        }
        const a0 = Math.atan2(ra.y - c.y, ra.x - c.x);
        const a1 = Math.atan2(rb.y - c.y, rb.x - c.x);
        let d = a1 - a0;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        const reach = Math.min(Math.hypot(ra.x - c.x, ra.y - c.y), Math.hypot(rb.x - c.x, rb.y - c.y));
        const r = Math.max(22, Math.min(70, 0.4 * reach));
        ctx.beginPath();
        ctx.arc(c.x, c.y, r, a0, a0 + d, d < 0);
        ctx.stroke();
        const mid = a0 + d / 2;
        label(ctx, text, c.x + (r + 18) * Math.cos(mid), c.y + (r + 18) * Math.sin(mid), color, pal, true);
        break;
      }
      case 'position': {
        const p = scr({ x: val.x, y: val.y });
        ctx.beginPath();
        ctx.moveTo(p.x - 6, p.y);
        ctx.lineTo(p.x + 6, p.y);
        ctx.moveTo(p.x, p.y - 6);
        ctx.lineTo(p.x, p.y + 6);
        ctx.stroke();
        label(ctx, `${L(val.x)}, ${L(val.y)}`, p.x + 10, p.y - 12, color, pal);
        break;
      }
      case 'clearance': {
        const a = scr(val.result.a);
        const b = scr(val.result.b);
        ctx.setLineDash([3, 3]);
        dimLine(ctx, a, b);
        ctx.setLineDash([]);
        const text = val.result.overlap ? `overlap${mark}` : `${L(val.value)}${mark}`;
        label(
          ctx,
          text,
          (a.x + b.x) / 2 + 10,
          (a.y + b.y) / 2 - 14,
          val.result.overlap ? pal.accent : color,
          pal,
        );
        break;
      }
    }
  }
}

function dimLine(ctx: CanvasRenderingContext2D, a: Point, b: Point): void {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l = Math.hypot(dx, dy) || 1;
  const nx = (-dy / l) * 5;
  const ny = (dx / l) * 5;
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  ctx.moveTo(a.x - nx, a.y - ny);
  ctx.lineTo(a.x + nx, a.y + ny);
  ctx.moveTo(b.x - nx, b.y - ny);
  ctx.lineTo(b.x + nx, b.y + ny);
  ctx.stroke();
}

/**
 * Suggestions (ADR-015), in the accent colour and dashed so they never read as the drawing: a
 * halo along a suggested part's ink, a dashed ring at a pin (ticks under it for the ground), the
 * fitted line, circle or arc of a shape. The picked one is drawn solid.
 */
function drawSuggestions(
  ctx: CanvasRenderingContext2D,
  s: SceneState,
  sg: { list: readonly Suggestion[]; selected: string | null },
): void {
  const { view: v, dpr, palette: pal, display } = s;
  const scr = (p: Point) => worldToScreen(v, p.x, p.y);
  const k = pxPerMetre(v);
  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const trace = (pts: Point[]) => {
    ctx.beginPath();
    pts.forEach((p, i) => {
      const q = scr(p);
      if (i) ctx.lineTo(q.x, q.y);
      else ctx.moveTo(q.x, q.y);
    });
  };
  /** An item's points in the world: ink and shapes on a part are kept in the part's frame. */
  const inkPoints = (id: string): Point[] => {
    const toWorld = (owner: string | undefined) => {
      const pose = owner ? display.model.bodies.find((b) => b.id === owner)?.pose : undefined;
      return (q: Point): Point => (pose ? bodyPointToWorld(pose, q.x, q.y) : q);
    };
    const st = display.sketch.strokes.find((x) => x.id === id);
    if (st) {
      const w = toWorld(st.ownerBodyId);
      const pts: Point[] = [];
      for (let i = 0; i + 1 < st.samples.length; i += 4)
        pts.push(w({ x: st.samples[i]!, y: st.samples[i + 1]! }));
      return pts;
    }
    const p = display.sketch.primitives.find((x) => x.id === id);
    const w = toWorld(p?.ownerBodyId);
    if (p?.kind === 'segment') return [p.start, p.end].map(w);
    if (p?.kind === 'polyline') return (p.closed ? [...p.points, p.points[0]!] : p.points).map(w);
    if (p?.kind === 'circle' || p?.kind === 'arc') {
      const a0 = p.kind === 'arc' ? p.startAngle : 0;
      const sw = p.kind === 'arc' ? p.sweepAngle : 2 * Math.PI;
      return Array.from({ length: 49 }, (_, i) =>
        w({
          x: p.center.x + p.radius * Math.cos(a0 + (sw * i) / 48),
          y: p.center.y + p.radius * Math.sin(a0 + (sw * i) / 48),
        }),
      );
    }
    return [];
  };
  // Parts first (under), then shapes, then pins (on top).
  const order = [...sg.list].sort((a, b) => rank(a) - rank(b));
  for (const x of order) {
    const on = x.id === sg.selected;
    ctx.strokeStyle = pal.accent;
    ctx.fillStyle = pal.accent;
    if (x.kind === 'part') {
      if (EINK) {
        // No grey halo: the ink it rests on is traced bold (chosen) or dotted.
        ctx.setLineDash(on ? [] : [2, 4]);
        ctx.lineWidth = on ? 4 : 2;
      } else {
        ctx.setLineDash([]);
        ctx.globalAlpha = on ? 0.4 : 0.16;
        ctx.lineWidth = on ? 12 : 9;
      }
      for (const id of x.itemIds) {
        trace(inkPoints(id));
        ctx.stroke();
      }
    } else if (
      x.kind === 'gear' ||
      x.kind === 'belt' ||
      x.kind === 'rack' ||
      x.kind === 'cam' ||
      x.kind === 'slide'
    ) {
      // The ink it rests on with a halo, and a lettered badge where it acts.
      if (EINK) {
        // No grey halo: the ink it rests on is traced bold (chosen) or dotted.
        ctx.setLineDash(on ? [] : [2, 4]);
        ctx.lineWidth = on ? 4 : 2;
      } else {
        ctx.setLineDash([]);
        ctx.globalAlpha = on ? 0.4 : 0.16;
        ctx.lineWidth = on ? 12 : 9;
      }
      const ids =
        x.kind === 'gear' || x.kind === 'belt'
          ? [...x.wheels, ...(x.kind === 'belt' ? x.lines : [])]
          : x.kind === 'rack'
            ? [x.wheel, x.rack]
            : x.kind === 'cam'
              ? [x.cam, x.follower]
              : [x.slider, x.guide];
      for (const id of ids) {
        trace(inkPoints(id));
        ctx.stroke();
      }
      ctx.globalAlpha = on || EINK ? 1 : 0.8;
      ctx.lineWidth = on ? 2 : 1.5;
      ctx.setLineDash([4, 4]);
      const c = scr(x.at);
      ctx.fillStyle = pal.paper;
      ctx.beginPath();
      ctx.arc(c.x, c.y, on ? 9 : 7, 0, 2 * Math.PI);
      ctx.fill();
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = pal.accent;
      ctx.font = '600 10px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const letter =
        x.kind === 'gear'
          ? 'G'
          : x.kind === 'belt'
            ? x.crossed
              ? 'X'
              : 'B'
            : x.kind === 'rack'
              ? 'R'
              : x.kind === 'cam'
                ? 'C'
                : 'S';
      drawText(ctx, letter, c.x, c.y + 0.5);
      ctx.textAlign = 'start';
    } else if (x.kind === 'shape') {
      ctx.globalAlpha = on || EINK ? 1 : 0.75;
      ctx.lineWidth = on ? 2.5 : 1.5;
      ctx.setLineDash(on ? [] : [6, 4]);
      const p = x.primitive;
      if (p.kind === 'segment') trace([p.start, p.end]);
      else if (p.kind === 'circle' || p.kind === 'arc') {
        const c = scr(p.center);
        const r = p.radius * k;
        ctx.beginPath();
        if (p.kind === 'circle') ctx.arc(c.x, c.y, r, 0, 2 * Math.PI);
        // Screen y runs down: world angles are negated.
        else ctx.arc(c.x, c.y, r, -p.startAngle, -(p.startAngle + p.sweepAngle), p.sweepAngle > 0);
      }
      ctx.stroke();
    } else {
      const c = scr(x.at);
      ctx.globalAlpha = 1;
      ctx.setLineDash(on ? [] : [3, 3]);
      ctx.lineWidth = on ? 2.5 : 1.75;
      ctx.fillStyle = pal.paper;
      ctx.beginPath();
      ctx.arc(c.x, c.y, on ? 9 : 7, 0, 2 * Math.PI);
      ctx.fill();
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = pal.accent;
      ctx.beginPath();
      ctx.arc(c.x, c.y, 2, 0, 2 * Math.PI);
      ctx.fill();
      if (x.members.some((m) => m.kind === 'ground')) {
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        for (const dx of [-6, 0, 6]) {
          ctx.moveTo(c.x + dx, c.y + 12);
          ctx.lineTo(c.x + dx - 4, c.y + 17);
        }
        ctx.moveTo(c.x - 9, c.y + 12);
        ctx.lineTo(c.x + 9, c.y + 12);
        ctx.stroke();
      }
    }
  }
  ctx.restore();
}

/** Notes (M6): a dot at the note's point and its text beside it on a paper label. */
function drawNotes(ctx: CanvasRenderingContext2D, s: SceneState): void {
  const notes = s.display.annotations;
  if (!notes?.length) return;
  const { view: v, dpr, palette: pal } = s;
  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.font = `${NOTE_FONT_PX}px system-ui, -apple-system, 'Segoe UI', sans-serif`;
  ctx.textBaseline = 'middle';
  const looks = layerLooks(s.display);
  for (const a of notes) {
    const look = looks.of(a.layerId);
    if (look?.visible === false) continue;
    const w = noteWorld(s.display, a);
    const c = worldToScreen(v, w.x, w.y);
    const on = s.selection.has(a.id);
    const text = noteLabel(a);
    const tw = ctx.measureText(text).width;
    ctx.fillStyle = on ? pal.accent : pal.muted;
    ctx.beginPath();
    ctx.arc(c.x, c.y, 3, 0, 2 * Math.PI);
    ctx.fill();
    ctx.fillStyle = pal.paper;
    ctx.strokeStyle = on ? pal.accent : pal.muted;
    ctx.lineWidth = 1;
    const lx = c.x + NOTE_LABEL_OFFSET.x;
    const ly = c.y + NOTE_LABEL_OFFSET.y;
    ctx.beginPath();
    ctx.moveTo(c.x, c.y);
    ctx.lineTo(lx, ly + 6);
    ctx.stroke();
    ctx.beginPath();
    ctx.roundRect(lx, ly - 10, tw + 10, 20, 4);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = pal.ink;
    drawText(ctx, text, lx + 5, ly + 0.5);
  }
  ctx.restore();
}

const rank = (x: Suggestion) => (x.kind === 'part' ? 0 : x.kind === 'shape' ? 1 : x.kind === 'pin' ? 3 : 2);

export interface OverlayState {
  /** E Ink display profile: black and white only (plan §13.4). */
  eink?: boolean;
  view: ViewTransform;
  dpr: number;
  preview: ToolPreview | null;
  snap: SnapTarget | null;
  palette: Palette;
  units: UnitSettings;
  doc: Pick<ProjectDocument, 'scale'>;
}

export function drawOverlay(ctx: CanvasRenderingContext2D, o: OverlayState): void {
  EINK = !!o.eink;
  const { view: v, dpr, palette: pal } = o;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  const k = pxPerMetre(v);
  const approx = isApproximate(o.doc);
  const len = (m: number) => formatLength(m, o.units, { approximate: approx });
  const scr = (x: number, y: number) => worldToScreen(v, x, y);
  const p = o.preview;
  if (p) {
    if (p.kind === 'ink') {
      setWorld(ctx, v, dpr);
      ctx.fillStyle = pal.ink;
      ctx.fill(outlinePath(inkOutline(p.samples, p.width, false)));
    } else {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.strokeStyle = pal.accent;
      ctx.fillStyle = pal.accent;
      ctx.lineWidth = 1.5;
      ctx.lineCap = 'round';
      if (p.kind === 'segment') {
        const a = scr(p.start.x, p.start.y);
        const b = scr(p.end.x, p.end.y);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
        for (const q of [a, b]) {
          ctx.beginPath();
          ctx.arc(q.x, q.y, 3, 0, 2 * Math.PI);
          ctx.fill();
        }
        const Ln = Math.hypot(p.end.x - p.start.x, p.end.y - p.start.y);
        if (Ln > 0) label(ctx, len(Ln), b.x + 12, b.y - 14, pal.accent, pal);
      } else if (p.kind === 'circle' || p.kind === 'arc') {
        const c = scr(p.center.x, p.center.y);
        const r = p.radius * k;
        const start = p.kind === 'arc' ? p.startAngle : 0;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(c.x, c.y);
        ctx.lineTo(c.x + r * Math.cos(start), c.y - r * Math.sin(start));
        if (p.kind === 'arc' && p.stage === 2) {
          const end = start + p.sweep;
          ctx.moveTo(c.x, c.y);
          ctx.lineTo(c.x + r * Math.cos(end), c.y - r * Math.sin(end));
        }
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.beginPath();
        if (p.kind === 'circle') ctx.arc(c.x, c.y, r, 0, 2 * Math.PI);
        else if (p.stage === 2) ctx.arc(c.x, c.y, r, -start, -(start + p.sweep), p.sweep > 0);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(c.x, c.y, 3, 0, 2 * Math.PI);
        ctx.fill();
        if (p.radius > 0) {
          const box = p.kind === 'arc' && p.stage === 2 ? arcBox(p.center, p.radius, start, p.sweep) : null;
          const lx = box ? worldToScreen(v, box.maxX, 0).x : c.x + r * Math.cos(start);
          const ly = c.y - r * Math.sin(start);
          label(ctx, `R ${len(p.radius)}`, lx + 12, ly - 14, pal.accent, pal);
        }
      } else if (p.kind === 'erase') {
        const c = scr(p.at.x, p.at.y);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(c.x, c.y, p.radius * k, 0, 2 * Math.PI);
        ctx.stroke();
      } else if (p.kind === 'lasso') {
        // The loop as drawn, closed back to its start, lightly filled.
        ctx.save();
        ctx.strokeStyle = pal.geom;
        ctx.fillStyle = pal.geom;
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        p.points.forEach((q, i) => {
          const s0 = scr(q.x, q.y);
          if (i) ctx.lineTo(s0.x, s0.y);
          else ctx.moveTo(s0.x, s0.y);
        });
        ctx.closePath();
        ctx.stroke();
        if (!EINK) {
          ctx.globalAlpha = 0.06;
          ctx.fill();
        }
        ctx.restore();
      } else if (p.kind === 'marquee') {
        // CAD convention: a solid window (left to right) selects what it encloses; a dashed
        // green crossing box (right to left) selects what it touches.
        const a = scr(p.a.x, p.a.y);
        const b = scr(p.b.x, p.b.y);
        const colour = p.crossing ? pal.ok : pal.geom;
        ctx.save();
        ctx.strokeStyle = colour;
        ctx.fillStyle = colour;
        ctx.lineWidth = 1;
        if (p.crossing) ctx.setLineDash([5, 4]);
        ctx.strokeRect(
          Math.min(a.x, b.x) + 0.5,
          Math.min(a.y, b.y) + 0.5,
          Math.abs(b.x - a.x),
          Math.abs(b.y - a.y),
        );
        ctx.setLineDash([]);
        if (!EINK) {
          ctx.globalAlpha = 0.08;
          ctx.fillRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
          ctx.globalAlpha = 1;
        }
        ctx.restore();
        label(ctx, p.crossing ? 'Touches' : 'Encloses', b.x + 10, b.y + 16, colour, pal);
      } else if (p.kind === 'picks') {
        for (const l of p.lines) {
          const a = scr(l.a.x, l.a.y);
          const b = scr(l.b.x, l.b.y);
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }
        ctx.lineWidth = 1.5;
        if (p.rubber) {
          const a = scr(p.rubber.a.x, p.rubber.a.y);
          const b = scr(p.rubber.b.x, p.rubber.b.y);
          ctx.setLineDash([4, 3]);
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
          ctx.setLineDash([]);
        }
        for (const q of p.points) {
          const s = scr(q.x, q.y);
          ctx.beginPath();
          ctx.arc(s.x, s.y, 5, 0, 2 * Math.PI);
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(s.x, s.y, 1.5, 0, 2 * Math.PI);
          ctx.fill();
        }
      }
    }
  }
  if (o.snap) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const s = scr(o.snap.point.x, o.snap.point.y);
    ctx.strokeStyle = pal.accent;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    if (o.snap.kind === 'endpoint') ctx.rect(s.x - 5, s.y - 5, 10, 10);
    else if (o.snap.kind === 'midpoint') {
      ctx.moveTo(s.x, s.y - 6);
      ctx.lineTo(s.x + 6, s.y + 5);
      ctx.lineTo(s.x - 6, s.y + 5);
      ctx.closePath();
    } else ctx.arc(s.x, s.y, 6, 0, 2 * Math.PI);
    ctx.stroke();
  }
}

export function sizeCanvas(c: HTMLCanvasElement, w: number, h: number, dpr: number): boolean {
  const W = Math.max(1, Math.round(w * dpr));
  const H = Math.max(1, Math.round(h * dpr));
  if (c.width === W && c.height === H) return false;
  c.width = W;
  c.height = H;
  return true;
}
