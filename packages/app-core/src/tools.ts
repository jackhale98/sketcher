/**
 * Drawing tools as DOM-free state machines. The UI routes tool gestures here (via InputRouter),
 * draws `preview` on the overlay, shows `readout`, and the tool commits exactly one command per
 * completed gesture (one undo step, ADR-008).
 */

import type {
  Body,
  LineRef,
  Measurement,
  PointRef,
  Pose2,
  Primitive,
  ProjectDocument,
  Stroke,
  Underlay,
} from '@mechsketch/schema';
import { bodyById, deletionClosure, rotatePoseAbout, partBox, worldEntity, worldToLocal } from './bodies.ts';
import { DEFAULT_STROKE_TOLERANCE, defaultMeasurementName, evaluateMeasurement } from './measure.ts';
import { underlayAt } from './underlay.ts';
import { findEntity } from './document.ts';
import { noteAt } from './notes.ts';
import { pathOwner, pathRefFor } from './path.ts';
import {
  curvedSlotJointCommand,
  groundPartCommand,
  gearJointCommand,
  beltJointCommand,
  rackJointCommand,
  JOINT_MODES,
  JointError,
  bodyOfGeometry,
  pinJointCommand,
  sliderJointCommand,
  slotJointCommand,
  type JointMode,
  type JointResult,
} from './joints.ts';
import { SAMPLE_STRIDE, StrokeBuilder, strokeChord } from '@mechsketch/sketch';
import { applyCommand, type Command } from './commands.ts';
import { bodyPointToWorld, pxPerMetre, type Point, type ViewTransform } from './coords.ts';
import { dist, inflate } from './geometry.ts';
import { ulid } from './ids.ts';
import { fitInk, type Suggestion } from './recognize.ts';
import { ropeCommand, ropeShape, sideFromTap, startDrumSide, type RopeStopSpec } from './rope.ts';
import type { PointerKind, PointerSample, UpReason } from './input.ts';
import { freehandReadout, lineReadout, type Readout } from './readout.ts';
import { snapAngle, snapLineEnd, snapPoint, snapRadius, type SnapSettings } from './snapping.ts';
import {
  distanceToEntity,
  entitiesInside,
  entitiesTouching,
  hitAll,
  hitTest,
  snapTargets,
  type SceneIndex,
  type SnapTarget,
} from './spatial.ts';

export type ToolName =
  | 'select'
  | 'pen'
  | 'line'
  | 'circle'
  | 'arc'
  | 'erase'
  | 'measure'
  | 'joint'
  | 'suggest'
  | 'calibrate'
  | 'pick';

/** A pointer sample with its world position. */
export interface WorldSample extends PointerSample {
  wx: number;
  wy: number;
}

export interface ToolContext {
  doc: ProjectDocument;
  index: SceneIndex;
  view: ViewTransform;
  snap: SnapSettings;
  selection: ReadonlySet<string>;
  /** Ink width in CSS px at the moment of drawing. */
  inkWidthPx: number;
  inkColor: string;
  commit(cmd: Command, label: string): void;
  select(ids: string[], mode: 'replace' | 'add' | 'toggle'): void;
  /** Calibration needs the real length from the user: the UI asks, then commits. */
  requestCalibration(req: CalibrationRequest): void;
  /** Current rotation centre for a part (user-set, or the part's bounding-box centre). */
  pivotFor(bodyId: string): Point;
  setPivot(bodyId: string, p: Point): void;
  /** Solved dragging for parts joined into a mechanism (M4). Absent: parts move rigidly. */
  mechanism?: MechanismDragHost;
  /** Double tap on an item: open its details (the phone sheet expands). */
  showDetails?(): void;
  /** The images layer is hidden: images cannot be picked or dragged. */
  imagesHidden?: boolean;
  /** Notes are hidden (with the measurements layer): they cannot be picked. */
  notesHidden?: boolean;
  /** Note mode: the UI asks for the text, then adds the note at `at` (on `bodyId` if given). */
  requestNote?(at: Point, bodyId: string | null): void;
  /** A rope was just made (the UI offers to guide any part on it that is free to swing). */
  ropeMade?(jointId: string): void;
  /** A cam joint was made: the editor may offer to guide a free follower. */
  camMade?(jointId: string): void;
}

/**
 * Drag-to-explore (plan §9.6): the UI owns the solver session, the select tool only reports the
 * gesture. The solver keeps every joint satisfied and moves the grabbed point as close to the
 * pointer as the mechanism allows; the release commits all moved parts as one undo step.
 */
export interface MechanismDragHost {
  /** Whether this part is joined into the mechanism (its drag is solved). */
  isJointed(bodyId: string): boolean;
  /** Start dragging `bodyId`, grabbed at world point `at`. */
  begin(bodyId: string, at: Point): void;
  /** Move the grabbed point towards `target` (world). */
  move(target: Point): void;
  /** Release: commit the solved poses (true) or drop them (false). */
  end(commit: boolean): void;
}

export interface CalibrationRequest {
  referenceId: string;
  /** A newly drawn reference line, to be added in the same undo step as the calibration. */
  newSegment?: Extract<Primitive, { kind: 'segment' }>;
  currentLength: number;
}

export type ToolPreview =
  | { kind: 'ink'; samples: number[]; width: number }
  | { kind: 'segment'; start: Point; end: Point }
  | { kind: 'circle'; center: Point; radius: number }
  | { kind: 'arc'; center: Point; radius: number; startAngle: number; sweep: number; stage: 1 | 2 }
  | { kind: 'erase'; ids: string[]; at: Point; radius: number }
  /** crossing: drawn right to left, selects what it touches; else a window (encloses). */
  | { kind: 'marquee'; a: Point; b: Point; crossing: boolean }
  /** A freehand loop: selects what it (mostly) encloses. */
  | { kind: 'lasso'; points: Point[] }
  | { kind: 'picks'; points: Point[]; lines: { a: Point; b: Point }[]; rubber?: { a: Point; b: Point } };

export interface Tool {
  readonly name: ToolName;
  /** Acts on finger taps even when one finger pans (select, pick). */
  readonly wantsTap: boolean;
  /** Ids hidden while the gesture runs (eraser preview). */
  readonly hidden: ReadonlySet<string>;
  preview: ToolPreview | null;
  snap: SnapTarget | null;
  readout: Readout | null;
  /** What the tool wants next, for multi-step tools ("Tap the second point"). */
  prompt: string | null;
  /** A part pose being dragged (not yet committed). */
  posePreview: { bodyId: string; pose: Pose2 } | null;
  /** An underlay being dragged (not yet committed). */
  underlayPreview: Underlay | null;
  down(ctx: ToolContext, p: WorldSample): void;
  move(ctx: ToolContext, ps: WorldSample[]): void;
  up(ctx: ToolContext, p: WorldSample | null, reason: UpReason): void;
  abort(ctx: ToolContext): void;
  hover(ctx: ToolContext, p: WorldSample): void;
  /** Escape key: cancel a multi-step gesture. */
  escape(ctx: ToolContext): void;
}

const EMPTY: ReadonlySet<string> = new Set();
const mpp = (v: ViewTransform) => 1 / pxPerMetre(v);
const wp = (p: WorldSample): Point => ({ x: p.wx, y: p.wy });

abstract class BaseTool implements Tool {
  abstract readonly name: ToolName;
  readonly wantsTap: boolean = false;
  hidden: ReadonlySet<string> = EMPTY;
  preview: ToolPreview | null = null;
  snap: SnapTarget | null = null;
  readout: Readout | null = null;
  prompt: string | null = null;
  posePreview: { bodyId: string; pose: Pose2 } | null = null;
  underlayPreview: Underlay | null = null;
  abstract down(ctx: ToolContext, p: WorldSample): void;
  abstract move(ctx: ToolContext, ps: WorldSample[]): void;
  abstract up(ctx: ToolContext, p: WorldSample | null, reason: UpReason): void;
  abort(_ctx: ToolContext): void {
    this.reset();
  }
  hover(ctx: ToolContext, p: WorldSample): void {
    // Show where a point would snap before pressing.
    this.snap = snapPoint(wp(p), ctx.index, ctx.snap, mpp(ctx.view)).target ?? null;
  }
  escape(_ctx: ToolContext): void {
    this.reset();
  }
  protected reset(): void {
    this.preview = null;
    this.snap = null;
    this.readout = null;
    this.hidden = EMPTY;
    this.posePreview = null;
    this.underlayPreview = null;
  }
  protected snapped(ctx: ToolContext, p: WorldSample): Point {
    if (p.alt) {
      this.snap = null;
      return wp(p);
    }
    const s = snapPoint(wp(p), ctx.index, ctx.snap, mpp(ctx.view));
    this.snap = s.target ?? null;
    return s.point;
  }
}

/** Freehand ink. Raw samples are stored; smoothing is render-only. */
export class PenTool extends BaseTool {
  readonly name = 'pen';
  private builder: StrokeBuilder | null = null;
  private kind: PointerKind = 'mouse';
  private width = 0;

  down(ctx: ToolContext, p: WorldSample): void {
    // Mice report 0.5 while pressed and touch often 0 or 1: only pens give usable pressure.
    this.builder = new StrokeBuilder(p.kind === 'pen' && p.pressure > 0 && p.pressure !== 0.5);
    this.kind = p.kind;
    this.width = ctx.inkWidthPx * mpp(ctx.view);
    this.add(p);
  }

  move(_ctx: ToolContext, ps: WorldSample[]): void {
    for (const p of ps) this.add(p);
  }

  up(ctx: ToolContext, p: WorldSample | null, _reason: UpReason): void {
    const b = this.builder;
    if (!b) return;
    if (p) this.add(p);
    this.builder = null;
    if (b.count > 0) {
      const stroke: Stroke = {
        id: ulid(),
        sampleLayout: 'x,y,t,p',
        samples: b.samples,
        style: { color: ctx.inkColor, width: this.width },
        pointerType: this.kind,
      };
      ctx.commit({ type: 'add', strokes: [stroke] }, 'Draw stroke');
    }
    this.reset();
  }

  override abort(_ctx: ToolContext): void {
    this.builder = null;
    this.reset();
  }

  override hover(): void {}

  private add(p: WorldSample): void {
    const b = this.builder;
    if (!b) return;
    b.add(p.wx, p.wy, p.t, p.pressure);
    this.preview = { kind: 'ink', samples: b.samples, width: this.width };
    const c = strokeChord(b);
    if (c) this.readout = freehandReadout(c.start, c.end);
  }
}

/** Line segment: press-drag-release, or tap start then tap end. */
export class LineTool extends BaseTool {
  readonly name = 'line';
  private start: Point | null = null;
  private end: Point | null = null;
  private awaitingEnd = false;

  down(ctx: ToolContext, p: WorldSample): void {
    if (this.awaitingEnd && this.start) {
      this.track(ctx, p);
      return;
    }
    this.start = this.snapped(ctx, p);
    this.end = this.start;
    this.update();
  }

  move(ctx: ToolContext, ps: WorldSample[]): void {
    const p = ps[ps.length - 1];
    if (p && this.start) this.track(ctx, p);
  }

  override hover(ctx: ToolContext, p: WorldSample): void {
    if (this.awaitingEnd && this.start) this.track(ctx, p);
    else super.hover(ctx, p);
  }

  up(ctx: ToolContext, p: WorldSample | null, reason: UpReason): void {
    if (!this.start) return;
    if (p) this.track(ctx, p);
    const len = this.end ? dist(this.start, this.end) : 0;
    const minLen = 3 * mpp(ctx.view);
    if (len < minLen) {
      // A tap (no drag): wait for the second point. Anything else that short is discarded.
      if (reason === 'up' && !this.awaitingEnd) this.awaitingEnd = true;
      else this.reset();
      return;
    }
    const seg: Primitive = { kind: 'segment', id: ulid(), start: this.start, end: this.end! };
    ctx.commit({ type: 'add', primitives: [seg] }, 'Draw line');
    this.reset();
  }

  protected override reset(): void {
    super.reset();
    this.start = this.end = null;
    this.awaitingEnd = false;
  }

  private track(ctx: ToolContext, p: WorldSample): void {
    if (!this.start) return;
    if (p.alt) {
      this.end = wp(p);
      this.snap = null;
    } else {
      const s = snapLineEnd(this.start, wp(p), ctx.index, ctx.snap, mpp(ctx.view));
      this.end = s.point;
      this.snap = s.target ?? null;
    }
    this.update();
  }

  private update(): void {
    if (!this.start || !this.end) return;
    this.preview = { kind: 'segment', start: this.start, end: this.end };
    this.readout = lineReadout(this.start, this.end);
  }
}

/** Circle: press at the centre, drag out the radius. */
export class CircleTool extends BaseTool {
  readonly name = 'circle';
  private center: Point | null = null;
  private radius = 0;

  down(ctx: ToolContext, p: WorldSample): void {
    this.center = this.snapped(ctx, p);
    this.radius = 0;
    this.update();
  }

  move(ctx: ToolContext, ps: WorldSample[]): void {
    const p = ps[ps.length - 1];
    if (p) this.track(ctx, p);
  }

  up(ctx: ToolContext, p: WorldSample | null): void {
    if (!this.center) return;
    if (p) this.track(ctx, p);
    if (this.radius >= 3 * mpp(ctx.view)) {
      ctx.commit(
        {
          type: 'add',
          primitives: [{ kind: 'circle', id: ulid(), center: this.center, radius: this.radius }],
        },
        'Draw circle',
      );
    }
    this.center = null;
    this.reset();
  }

  private track(ctx: ToolContext, p: WorldSample): void {
    if (!this.center) return;
    const s = p.alt ? { point: wp(p) } : snapPoint(wp(p), ctx.index, ctx.snap, mpp(ctx.view));
    this.snap = 'target' in s && s.target ? s.target : null;
    const r = dist(this.center, s.point);
    this.radius = this.snap || p.alt ? r : snapRadius(r, ctx.snap);
    this.update();
  }

  private update(): void {
    if (!this.center) return;
    this.preview = { kind: 'circle', center: this.center, radius: this.radius };
    this.readout = { kind: 'circle', radius: this.radius };
  }
}

/** Arc: press at the centre and drag to the start point; then drag (or move and tap) to set the sweep. */
export class ArcTool extends BaseTool {
  readonly name = 'arc';
  private center: Point | null = null;
  private radius = 0;
  private startAngle = 0;
  private sweep = 0;
  private lastAngle = 0;
  private stage: 0 | 1 | 2 = 0;

  down(ctx: ToolContext, p: WorldSample): void {
    if (this.stage === 2) {
      this.trackSweep(ctx, p);
      return;
    }
    this.center = this.snapped(ctx, p);
    this.radius = 0;
    this.stage = 1;
    this.update();
  }

  move(ctx: ToolContext, ps: WorldSample[]): void {
    for (const p of ps) {
      if (this.stage === 1) this.trackRadius(ctx, p);
      else if (this.stage === 2) this.trackSweep(ctx, p);
    }
  }

  override hover(ctx: ToolContext, p: WorldSample): void {
    if (this.stage === 2) this.trackSweep(ctx, p);
    else super.hover(ctx, p);
  }

  up(ctx: ToolContext, p: WorldSample | null, reason: UpReason): void {
    if (this.stage === 1) {
      if (p) this.trackRadius(ctx, p);
      if (this.radius < 3 * mpp(ctx.view) || reason !== 'up') {
        this.reset();
        return;
      }
      this.stage = 2;
      this.sweep = 0;
      this.lastAngle = this.startAngle;
      this.update();
      return;
    }
    if (this.stage === 2) {
      if (p) this.trackSweep(ctx, p);
      if (Math.abs(this.sweep) >= (1 * Math.PI) / 180 && this.center) {
        ctx.commit(
          {
            type: 'add',
            primitives: [
              {
                kind: 'arc',
                id: ulid(),
                center: this.center,
                radius: this.radius,
                startAngle: this.startAngle,
                sweepAngle: this.sweep,
              },
            ],
          },
          'Draw arc',
        );
        this.reset();
      } else if (reason !== 'up') {
        this.reset();
      }
    }
  }

  protected override reset(): void {
    super.reset();
    this.center = null;
    this.stage = 0;
    this.sweep = 0;
  }

  private trackRadius(ctx: ToolContext, p: WorldSample): void {
    if (!this.center) return;
    const s = p.alt ? { point: wp(p) } : snapPoint(wp(p), ctx.index, ctx.snap, mpp(ctx.view));
    this.snap = 'target' in s && s.target ? s.target : null;
    const r = dist(this.center, s.point);
    this.radius = this.snap || p.alt ? r : snapRadius(r, ctx.snap);
    const a = Math.atan2(s.point.y - this.center.y, s.point.x - this.center.x);
    this.startAngle = this.snap || p.alt ? a : snapAngle(a, ctx.snap);
    this.update();
  }

  private trackSweep(ctx: ToolContext, p: WorldSample): void {
    if (!this.center) return;
    const a = Math.atan2(p.wy - this.center.y, p.wx - this.center.x);
    let d = a - this.lastAngle;
    d = Math.atan2(Math.sin(d), Math.cos(d)); // unwrap: follow the pointer round past ±180°
    this.lastAngle = a;
    const raw = Math.max(-2 * Math.PI + 1e-6, Math.min(2 * Math.PI - 1e-6, this.rawSweep + d));
    this.rawSweep = raw;
    // Round to the step, but never past a full turn (a step need not divide it).
    const s = p.alt ? raw : snapAngle(raw, ctx.snap);
    this.sweep = Math.max(-2 * Math.PI, Math.min(2 * Math.PI, s));
    this.snap = null;
    this.update();
  }

  private rawSweep = 0;

  private update(): void {
    if (!this.center) return;
    if (this.stage === 1) this.rawSweep = 0;
    this.preview = {
      kind: 'arc',
      center: this.center,
      radius: this.radius,
      startAngle: this.startAngle,
      sweep: this.sweep,
      stage: this.stage === 2 ? 2 : 1,
    };
    this.readout = { kind: 'arc', radius: this.radius, sweep: this.sweep };
  }
}

/** Eraser: everything the eraser touches during one drag is removed in one undo step. */
export class EraseTool extends BaseTool {
  readonly name = 'erase';
  private ids = new Set<string>();
  radiusPx = 10;

  down(ctx: ToolContext, p: WorldSample): void {
    this.ids = new Set();
    this.at(ctx, p);
  }

  move(ctx: ToolContext, ps: WorldSample[]): void {
    for (const p of ps) this.at(ctx, p);
  }

  up(ctx: ToolContext, p: WorldSample | null): void {
    if (p) this.at(ctx, p);
    // Anything that depends on the erased ink goes too (e.g. a sweep along it), in one step.
    if (this.ids.size > 0)
      ctx.commit({ type: 'remove', ids: [...deletionClosure(ctx.doc, this.ids)] }, 'Erase');
    this.ids = new Set();
    this.reset();
  }

  override hover(): void {}

  private at(ctx: ToolContext, p: WorldSample): void {
    const r = this.radiusPx * mpp(ctx.view);
    for (const id of hitAll(ctx.index, wp(p), r)) this.ids.add(id);
    this.hidden = this.ids;
    this.preview = { kind: 'erase', ids: [...this.ids], at: wp(p), radius: r };
  }
}

/** Share of an item's points a lasso must enclose: a hand-drawn loop can clip an end. */
export const LASSO_SHARE = 0.8;

function insidePolygon(q: Point, poly: readonly Point[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const b = poly[j]!;
    if (a.y > q.y !== b.y > q.y && q.x < ((b.x - a.x) * (q.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Points along an entity (world), for the lasso. */
function entityPoints(doc: ProjectDocument, id: string): Point[] {
  const e = findEntity(doc, id);
  if (!e) return [];
  const w = worldEntity(doc, e);
  if (w.kind === 'stroke') {
    const out: Point[] = [];
    for (let i = 0; i + 1 < w.value.samples.length; i += SAMPLE_STRIDE)
      out.push({ x: w.value.samples[i]!, y: w.value.samples[i + 1]! });
    return out;
  }
  const p = w.value;
  switch (p.kind) {
    case 'point':
      return [p.at];
    case 'segment':
      return Array.from({ length: 9 }, (_, k) => ({
        x: p.start.x + ((p.end.x - p.start.x) * k) / 8,
        y: p.start.y + ((p.end.y - p.start.y) * k) / 8,
      }));
    case 'polyline':
      return p.points;
    case 'circle':
    case 'arc': {
      const a0 = p.kind === 'arc' ? p.startAngle : 0;
      const sw = p.kind === 'arc' ? p.sweepAngle : 2 * Math.PI;
      return Array.from({ length: 25 }, (_, k) => ({
        x: p.center.x + p.radius * Math.cos(a0 + (sw * k) / 24),
        y: p.center.y + p.radius * Math.sin(a0 + (sw * k) / 24),
      }));
    }
  }
}

/** Entities a freehand loop encloses (at least LASSO_SHARE of their points inside it). */
export function lassoHits(doc: ProjectDocument, index: SceneIndex, loop: readonly Point[]): string[] {
  if (loop.length < 3) return [];
  const box = {
    minX: Math.min(...loop.map((q) => q.x)),
    minY: Math.min(...loop.map((q) => q.y)),
    maxX: Math.max(...loop.map((q) => q.x)),
    maxY: Math.max(...loop.map((q) => q.y)),
  };
  return entitiesTouching(index, box).filter((id) => {
    const pts = entityPoints(doc, id);
    return pts.length > 0 && pts.filter((q) => insidePolygon(q, loop)).length >= LASSO_SHARE * pts.length;
  });
}

/** Rotate handle and pivot of a selected part, in world coordinates. */
export function partHandles(
  ctx: Pick<ToolContext, 'doc' | 'view' | 'pivotFor'>,
  bodyId: string,
): { pivot: Point; rotate: Point } | null {
  const box = partBox(ctx.doc, bodyId);
  if (!(box.minX <= box.maxX)) return null;
  return {
    pivot: ctx.pivotFor(bodyId),
    rotate: { x: (box.minX + box.maxX) / 2, y: box.maxY + 28 * mpp(ctx.view) },
  };
}

type SelectMode =
  | { kind: 'idle' }
  | { kind: 'press'; start: WorldSample; hit: string | null; part: string | null; underlay: Underlay | null }
  | { kind: 'move'; start: WorldSample; bodyId: string; from: Pose2 }
  | { kind: 'mech'; bodyId: string }
  | { kind: 'rotate'; bodyId: string; from: Pose2; pivot: Point; a0: number }
  | { kind: 'underlay'; start: WorldSample; from: Underlay }
  | { kind: 'marquee'; start: WorldSample }
  | { kind: 'lasso'; start: WorldSample; points: Point[] };

/**
 * Select: tap an item (Shift toggles); drag a box around items. Geometry that belongs to a part
 * selects the whole part, and dragging a part moves it. With one part selected, drag its round
 * handle to rotate about its pivot (the pivot is set from the inspector, so it never competes
 * with dragging the part). Unlocked images can be dragged.
 */
/** Two taps on the same item within this time and distance (screen px) are a double tap. */
const DOUBLE_TAP_MS = 400;
const DOUBLE_TAP_PX = 24;

export class SelectTool extends BaseTool {
  readonly name = 'select';
  override readonly wantsTap = true;
  private mode: SelectMode = { kind: 'idle' };
  /** Dragging on empty sheet draws a box, or a freehand lasso. */
  area: 'box' | 'lasso' = 'box';
  /** A drag is under way (moving a part, the mechanism or an image, or drawing a box). */
  get dragging(): boolean {
    return this.mode.kind !== 'idle' && this.mode.kind !== 'press';
  }
  /** The last single tap, to recognise a double tap on the same item. */
  private lastTap: { id: string; t: number; x: number; y: number } | null = null;

  down(ctx: ToolContext, p: WorldSample): void {
    const at = wp(p);
    const px = mpp(ctx.view);
    const sel = [...ctx.selection];
    if (sel.length === 1 && bodyById(ctx.doc, sel[0]!)) {
      const h = partHandles(ctx, sel[0]!);
      const body = bodyById(ctx.doc, sel[0]!)!;
      if (h && dist(at, h.rotate) <= 16 * px) {
        if (ctx.mechanism?.isJointed(body.id)) {
          // A jointed part turns as the mechanism allows: drag its handle point.
          ctx.mechanism.begin(body.id, h.rotate);
          this.mode = { kind: 'mech', bodyId: body.id };
          return;
        }
        this.mode = {
          kind: 'rotate',
          bodyId: body.id,
          from: body.pose,
          pivot: h.pivot,
          a0: Math.atan2(at.y - h.pivot.y, at.x - h.pivot.x),
        };
        return;
      }
    }
    // A note's dot or label first: it sits on top of the drawing.
    const note = ctx.notesHidden ? null : noteAt(ctx.doc, at, px);
    const hit = note ?? hitTest(ctx.index, at, 10 * px);
    const part = hit && !note ? (ctx.index.owner(hit) ?? null) : null;
    this.mode = {
      kind: 'press',
      start: p,
      hit,
      part,
      underlay: hit || ctx.imagesHidden ? null : underlayAt(ctx.doc, at),
    };
  }

  move(ctx: ToolContext, ps: WorldSample[]): void {
    const p = ps[ps.length - 1];
    if (!p) return;
    const m = this.mode;
    if (m.kind === 'press' && Math.hypot(p.x - m.start.x, p.y - m.start.y) > 6) {
      if (m.part) {
        const body = bodyById(ctx.doc, m.part)!;
        if (!ctx.selection.has(m.part)) ctx.select([m.part], m.start.shift ? 'add' : 'replace');
        if (ctx.mechanism?.isJointed(m.part)) {
          ctx.mechanism.begin(m.part, wp(m.start));
          this.mode = { kind: 'mech', bodyId: m.part };
        } else this.mode = { kind: 'move', start: m.start, bodyId: m.part, from: body.pose };
      } else if (m.underlay && !m.underlay.locked && !m.hit) {
        ctx.select([m.underlay.id], 'replace');
        this.mode = { kind: 'underlay', start: m.start, from: m.underlay };
      } else if (this.area === 'lasso') {
        this.mode = { kind: 'lasso', start: m.start, points: [wp(m.start)] };
      } else {
        this.mode = { kind: 'marquee', start: m.start };
      }
    }
    const n = this.mode;
    switch (n.kind) {
      case 'mech':
        ctx.mechanism?.move(wp(p));
        break;
      case 'move': {
        const dx = p.wx - n.start.wx;
        const dy = p.wy - n.start.wy;
        this.posePreview = { bodyId: n.bodyId, pose: { ...n.from, x: n.from.x + dx, y: n.from.y + dy } };
        this.readout = { kind: 'move', dx, dy, rotation: 0 };
        break;
      }
      case 'rotate': {
        const a = Math.atan2(p.wy - n.pivot.y, p.wx - n.pivot.x);
        let d = Math.atan2(Math.sin(a - n.a0), Math.cos(a - n.a0));
        if (!p.alt) d = snapAngle(d, ctx.snap);
        const pose = rotatePoseAbout(n.from, n.pivot, d);
        this.posePreview = { bodyId: n.bodyId, pose };
        this.readout = { kind: 'move', dx: pose.x - n.from.x, dy: pose.y - n.from.y, rotation: d };
        break;
      }
      case 'underlay': {
        const dx = p.wx - n.start.wx;
        const dy = p.wy - n.start.wy;
        this.underlayPreview = {
          ...n.from,
          transform: { ...n.from.transform, x: n.from.transform.x + dx, y: n.from.transform.y + dy },
        };
        this.readout = { kind: 'move', dx, dy, rotation: 0 };
        break;
      }
      case 'marquee':
        this.preview = { kind: 'marquee', a: wp(n.start), b: wp(p), crossing: p.x < n.start.x };
        break;
      case 'lasso':
        for (const q of ps) n.points.push(wp(q));
        this.preview = { kind: 'lasso', points: [...n.points] };
        break;
    }
  }

  up(ctx: ToolContext, p: WorldSample | null, reason: UpReason): void {
    const m = this.mode;
    this.mode = { kind: 'idle' };
    if (m.kind === 'mech') {
      if (p) ctx.mechanism?.move(wp(p));
      ctx.mechanism?.end(reason === 'up');
    } else if (m.kind === 'move' || m.kind === 'rotate') {
      const pv = this.posePreview;
      const body = bodyById(ctx.doc, m.bodyId);
      if (
        pv &&
        body &&
        (pv.pose.x !== m.from.x || pv.pose.y !== m.from.y || pv.pose.theta !== m.from.theta)
      ) {
        ctx.commit(
          { type: 'replace', items: { bodies: [{ ...body, pose: pv.pose }] } },
          m.kind === 'move' ? 'Move part' : 'Rotate part',
        );
      }
    } else if (m.kind === 'underlay') {
      if (this.underlayPreview)
        ctx.commit({ type: 'replace', items: { underlays: [this.underlayPreview] } }, 'Move image');
    } else if (m.kind === 'marquee' && p && reason === 'up') {
      const a = wp(m.start);
      const b = wp(p);
      const box = {
        minX: Math.min(a.x, b.x),
        minY: Math.min(a.y, b.y),
        maxX: Math.max(a.x, b.x),
        maxY: Math.max(a.y, b.y),
      };
      // CAD convention: left to right selects what the box encloses (window); right to left,
      // anything it touches (crossing). Direction is judged on screen.
      const hits = p.x < m.start.x ? entitiesTouching(ctx.index, box) : entitiesInside(ctx.index, box);
      const ids = new Set(hits.map((id) => ctx.index.owner(id) ?? id));
      ctx.select([...ids], m.start.shift ? 'add' : 'replace');
    } else if (m.kind === 'lasso' && p && reason === 'up') {
      const hits = lassoHits(ctx.doc, ctx.index, [...m.points, wp(p)]);
      const ids = new Set(hits.map((id) => ctx.index.owner(id) ?? id));
      ctx.select([...ids], m.start.shift ? 'add' : 'replace');
    } else if (m.kind === 'press' && reason === 'up') {
      const target = m.part ?? m.hit ?? m.underlay?.id ?? null;
      const last = this.lastTap;
      const double =
        !!target &&
        last?.id === target &&
        m.start.t - last.t <= DOUBLE_TAP_MS &&
        Math.hypot(m.start.x - last.x, m.start.y - last.y) <= DOUBLE_TAP_PX;
      this.lastTap = target && !double ? { id: target, t: m.start.t, x: m.start.x, y: m.start.y } : null;
      if (double) {
        // The first tap already chose; the second opens the details (never toggles it back off).
        ctx.select([target], m.start.shift ? 'add' : 'replace');
        ctx.showDetails?.();
      } else if (target) ctx.select([target], m.start.shift ? 'toggle' : 'replace');
      else if (!m.start.shift) ctx.select([], 'replace');
    }
    this.reset();
  }

  override hover(): void {}

  override escape(ctx: ToolContext): void {
    if (this.mode.kind === 'mech') ctx.mechanism?.end(false);
    this.mode = { kind: 'idle' };
    super.escape(ctx);
  }

  override abort(ctx: ToolContext): void {
    if (this.mode.kind === 'mech') ctx.mechanism?.end(false);
    this.mode = { kind: 'idle' };
    super.abort(ctx);
  }
}

/** Set scale: tap an existing line or stroke, or draw a reference line; the UI asks for its length. */
export class CalibrateTool extends BaseTool {
  readonly name = 'calibrate';
  override readonly wantsTap = true;
  private line = new LineTool();
  private pressed: WorldSample | null = null;
  private drawing = false;

  down(ctx: ToolContext, p: WorldSample): void {
    this.pressed = p;
    this.drawing = false;
    this.line.down(ctx, p);
  }

  move(ctx: ToolContext, ps: WorldSample[]): void {
    const p = ps[ps.length - 1];
    if (!p || !this.pressed) return;
    if (!this.drawing && Math.hypot(p.x - this.pressed.x, p.y - this.pressed.y) > 6) this.drawing = true;
    if (this.drawing) {
      this.line.move(ctx, ps);
      this.preview = this.line.preview;
      this.readout = this.line.readout;
      this.snap = this.line.snap;
    }
  }

  up(ctx: ToolContext, p: WorldSample | null, reason: UpReason): void {
    const pressed = this.pressed;
    this.pressed = null;
    if (!pressed) return;
    if (!this.drawing) {
      this.line.escape(ctx);
      if (reason !== 'up') return this.reset();
      const hit = hitTest(ctx.index, wp(pressed), 12 * mpp(ctx.view));
      const ref = hit ? calibrationCandidate(ctx.doc, hit) : null;
      if (ref) ctx.requestCalibration(ref);
      this.reset();
      return;
    }
    // Capture the line the sub-tool would commit, without committing it.
    let seg: Extract<Primitive, { kind: 'segment' }> | undefined;
    const capture: ToolContext = {
      ...ctx,
      commit: (cmd) => {
        if (cmd.type === 'add' && cmd.primitives?.[0]?.kind === 'segment') seg = cmd.primitives[0];
      },
    };
    this.line.up(capture, p, reason);
    if (seg)
      ctx.requestCalibration({
        referenceId: seg.id,
        newSegment: seg,
        currentLength: dist(seg.start, seg.end),
      });
    this.line.escape(ctx);
    this.drawing = false;
    this.reset();
  }

  override hover(): void {}
}

function calibrationCandidate(doc: ProjectDocument, id: string): CalibrationRequest | null {
  const seg = doc.sketch.primitives.find((x) => x.id === id);
  if (seg?.kind === 'segment') return { referenceId: id, currentLength: dist(seg.start, seg.end) };
  const s = doc.sketch.strokes.find((x) => x.id === id);
  if (s) {
    const c = strokeChord(s);
    if (c && dist(c.start, c.end) > 0) return { referenceId: id, currentLength: dist(c.start, c.end) };
  }
  return null;
}

export type MeasureMode = 'distance' | 'delta' | 'angle' | 'angle3' | 'position' | 'clearance' | 'note';

export const MEASURE_MODES: readonly { mode: MeasureMode; label: string; steps: string[] }[] = [
  { mode: 'distance', label: 'Distance', steps: ['Tap the first point', 'Tap the second point, or a line'] },
  { mode: 'delta', label: 'Δx / Δy', steps: ['Tap the first point', 'Tap the second point'] },
  { mode: 'angle', label: 'Angle', steps: ['Tap the first line', 'Tap the second line'] },
  {
    mode: 'angle3',
    label: '3-point angle',
    steps: ['Tap a point on the first arm', 'Tap the vertex', 'Tap a point on the second arm'],
  },
  { mode: 'position', label: 'Point', steps: ['Tap a point'] },
  { mode: 'clearance', label: 'Clearance', steps: ['Tap the first part', 'Tap the second part'] },
  { mode: 'note', label: 'Note', steps: ['Tap where the note goes (on a part, it moves with it)'] },
];

type Picked =
  | {
      kind: 'point';
      ref: PointRef;
      at: Point;
      newPoint?: { bodyId: string; id: string; x: number; y: number };
    }
  | { kind: 'line'; ref: LineRef; a: Point; b: Point }
  | { kind: 'part'; bodyId: string; at: Point };

/**
 * Pin measurements (plan §6.4). Points snap to key points of geometry (endpoints, centres,
 * midpoints) and are referenced by stable ids; a tap on a part's geometry pins a new reference
 * point on that part, so the measurement follows the part; elsewhere it pins a fixed world point.
 */
export class MeasureTool extends BaseTool {
  readonly name = 'measure';
  override readonly wantsTap = true;
  private picks: Picked[] = [];
  private hoverAt: Point | null = null;

  constructor(
    public mode: MeasureMode = 'distance',
    /** When set, the picks replace this measurement's references (reattach). */
    public reattachId: string | null = null,
  ) {
    super();
    this.prompt = this.steps()[0]!;
  }

  private steps(): string[] {
    return MEASURE_MODES.find((m) => m.mode === this.mode)!.steps;
  }

  setMode(mode: MeasureMode): void {
    this.mode = mode;
    this.picks = [];
    this.reset();
  }

  down(): void {}
  move(): void {}

  up(ctx: ToolContext, p: WorldSample | null, reason: UpReason): void {
    if (!p || reason !== 'up') return;
    if (this.mode === 'note') {
      const hit = hitTest(ctx.index, wp(p), (p.kind === 'touch' ? 20 : 12) * mpp(ctx.view));
      ctx.requestNote?.(wp(p), (hit && ctx.index.owner(hit)) || null);
      return;
    }
    const pick = this.pick(ctx, p);
    if (!pick) {
      this.prompt =
        this.mode === 'clearance'
          ? 'Tap geometry that belongs to a part (group it first)'
          : this.mode === 'angle'
            ? 'Tap a straight line made with the Line tool (for freehand, use 3-point angle)'
            : this.prompt;
      return;
    }
    this.picks.push(pick);
    if (this.picks.length === this.steps().length) {
      this.commitMeasurement(ctx);
      this.picks = [];
    }
    this.refresh(ctx);
  }

  override hover(ctx: ToolContext, p: WorldSample): void {
    this.hoverAt = wp(p);
    this.snap =
      this.mode === 'clearance' || this.mode === 'angle'
        ? null
        : (snapPoint(wp(p), ctx.index, { ...ctx.snap, enabled: true }, mpp(ctx.view)).target ?? null);
    this.refresh(ctx);
  }

  protected override reset(): void {
    super.reset();
    this.picks = [];
    this.prompt = this.steps()[0]!;
  }

  private refresh(ctx: ToolContext): void {
    const points = this.picks.flatMap((k) => (k.kind === 'point' || k.kind === 'part' ? [k.at] : []));
    const lines = this.picks.flatMap((k) => (k.kind === 'line' ? [{ a: k.a, b: k.b }] : []));
    const last = this.picks[this.picks.length - 1];
    const target = this.snap?.point ?? this.hoverAt;
    const rubber =
      last && last.kind === 'point' && target && this.mode !== 'angle'
        ? { a: last.at, b: target }
        : undefined;
    this.preview = this.picks.length ? { kind: 'picks', points, lines, ...(rubber ? { rubber } : {}) } : null;
    this.prompt = this.steps()[this.picks.length] ?? null;
    if (rubber && (this.mode === 'distance' || this.mode === 'delta'))
      this.readout = lineReadout(rubber.a, rubber.b);
    void ctx;
  }

  private pick(ctx: ToolContext, p: WorldSample): Picked | null {
    const at = wp(p);
    const px = mpp(ctx.view);
    const wantLine = this.mode === 'angle' || (this.mode === 'distance' && this.picks.length === 1);
    if (this.mode === 'clearance') {
      const hit = hitTest(ctx.index, at, 12 * px);
      const owner = hit ? ctx.index.owner(hit) : undefined;
      if (!owner || this.picks.some((k) => k.kind === 'part' && k.bodyId === owner)) return null;
      return { kind: 'part', bodyId: owner, at };
    }
    if (this.mode === 'angle') return this.linePick(ctx, at);
    const s = p.alt
      ? null
      : snapPoint(at, ctx.index, { ...ctx.snap, enabled: true, endpoints: true, midpoints: true }, px).target;
    if (s) {
      const e = ctx.index.entity(s.entityId);
      if (e?.kind === 'primitive')
        return {
          kind: 'point',
          ref: { kind: 'primitivePoint', primitiveId: s.entityId, role: s.role },
          at: s.point,
        };
      const owner = ctx.index.owner(s.entityId);
      return owner
        ? this.bodyPoint(ctx, owner, s.point)
        : { kind: 'point', ref: { kind: 'world', x: s.point.x, y: s.point.y }, at: s.point };
    }
    if (wantLine) {
      const l = this.linePick(ctx, at);
      if (l) return l;
    }
    const hit = hitTest(ctx.index, at, 10 * px);
    const owner = hit ? ctx.index.owner(hit) : undefined;
    return owner
      ? this.bodyPoint(ctx, owner, at)
      : { kind: 'point', ref: { kind: 'world', x: at.x, y: at.y }, at };
  }

  private linePick(ctx: ToolContext, at: Point): Picked | null {
    const hit = hitTest(ctx.index, at, 10 * mpp(ctx.view));
    const e = hit ? ctx.index.entity(hit) : null;
    if (e?.kind !== 'primitive' || e.value.kind !== 'segment') return null;
    return {
      kind: 'line',
      ref: { kind: 'segment', primitiveId: e.value.id },
      a: e.value.start,
      b: e.value.end,
    };
  }

  private bodyPoint(ctx: ToolContext, bodyId: string, at: Point): Picked {
    const body = bodyById(ctx.doc, bodyId)!;
    const local = worldToLocal(body.pose, at);
    const id = ulid();
    return {
      kind: 'point',
      ref: { kind: 'bodyPoint', bodyId, pointId: id },
      at,
      newPoint: { bodyId, id, x: local.x, y: local.y },
    };
  }

  private commitMeasurement(ctx: ToolContext): void {
    if (this.mode === 'note') return; // notes are added by the UI (requestNote)
    const mode = this.mode;
    const k = this.picks;
    const pt = (i: number) => (k[i] as Extract<Picked, { kind: 'point' }>).ref;
    const old = this.reattachId ? ctx.doc.measurements.find((m) => m.id === this.reattachId) : undefined;
    const base = old
      ? {
          id: old.id,
          name: old.name,
          ...(old.target ? { target: old.target } : {}),
          ...(old.hidden ? { hidden: old.hidden } : {}),
        }
      : { id: ulid(), name: defaultMeasurementName(ctx.doc, mode === 'angle3' ? 'angle' : mode) };
    let m: Measurement;
    switch (mode) {
      case 'distance': {
        const to = k[1]!;
        m = {
          kind: 'distance',
          ...base,
          from: pt(0),
          to: to.kind === 'line' ? to.ref : (to as Extract<Picked, { kind: 'point' }>).ref,
        };
        break;
      }
      case 'delta':
        m = { kind: 'delta', ...base, from: pt(0), to: pt(1) };
        break;
      case 'position':
        m = { kind: 'position', ...base, point: pt(0) };
        break;
      case 'angle':
        m = {
          kind: 'angle',
          ...base,
          between: {
            kind: 'lines',
            lineA: (k[0] as Extract<Picked, { kind: 'line' }>).ref,
            lineB: (k[1] as Extract<Picked, { kind: 'line' }>).ref,
          },
        };
        break;
      case 'angle3':
        m = { kind: 'angle', ...base, between: { kind: 'points', armA: pt(0), vertex: pt(1), armB: pt(2) } };
        break;
      case 'clearance':
        m = {
          kind: 'clearance',
          ...base,
          bodyA: (k[0] as Extract<Picked, { kind: 'part' }>).bodyId,
          bodyB: (k[1] as Extract<Picked, { kind: 'part' }>).bodyId,
          strokeTolerance: old?.kind === 'clearance' ? old.strokeTolerance : DEFAULT_STROKE_TOLERANCE,
        };
        break;
    }
    // New reference points on parts, grouped per part.
    const byBody = new Map<string, Body>();
    for (const x of k) {
      if (x.kind !== 'point' || !x.newPoint) continue;
      const b = byBody.get(x.newPoint.bodyId) ?? bodyById(ctx.doc, x.newPoint.bodyId)!;
      byBody.set(b.id, {
        ...b,
        referencePoints: [...b.referencePoints, { id: x.newPoint.id, x: x.newPoint.x, y: x.newPoint.y }],
      });
    }
    const cmds: Command[] = [];
    if (byBody.size) cmds.push({ type: 'replace', items: { bodies: [...byBody.values()] } });
    cmds.push(old ? { type: 'replace', items: { measurements: [m] } } : { type: 'add', measurements: [m] });
    ctx.commit(
      cmds.length === 1 ? cmds[0]! : { type: 'batch', commands: cmds },
      old ? 'Reattach measurement' : `Pin ${m.name.toLowerCase()}`,
    );
    const ev = evaluateMeasurement(ctx.doc, m);
    const v = ev.value;
    this.readout =
      v?.kind === 'distance'
        ? lineReadout(v.from, v.to)
        : v?.kind === 'delta'
          ? lineReadout(v.from, v.to)
          : v?.kind === 'angle'
            ? { kind: 'angle', angle: v.value }
            : v?.kind === 'position'
              ? { kind: 'point', x: v.x, y: v.y }
              : v?.kind === 'clearance'
                ? { kind: 'clearance', distance: v.value, overlap: v.result.overlap }
                : null;
    if (!old) ctx.select([m.id], 'replace');
    this.reattachId = null;
  }
}

/** Loose ink and shapes (in no part) within `tol` of `p`, nearest first. */
export function looseAt(ctx: Pick<ToolContext, 'doc' | 'index'>, p: Point, tol: number): string[] {
  const hits: { id: string; d: number }[] = [];
  for (const id of ctx.index.query(inflate({ minX: p.x, minY: p.y, maxX: p.x, maxY: p.y }, tol))) {
    if (ctx.index.owner(id)) continue;
    const e = ctx.index.entity(id)!;
    if (e.kind !== 'stroke' && e.kind !== 'primitive') continue;
    const d = distanceToEntity(e, p);
    if (d <= tol) hits.push({ id, d });
  }
  return hits.sort((a, b) => a.d - b.d).map((h) => h.id);
}

/**
 * Parts whose geometry passes within `tol` of `p`, nearest first; loose geometry counts as the
 * ground. Used to decide what a joint tap connects.
 */
export function bodiesAt(ctx: Pick<ToolContext, 'doc' | 'index'>, p: Point, tol: number): string[] {
  // Near the outline, or at the centre of a circle or arc (a wheel is pinned at its centre).
  const hits: { id: string; d: number }[] = [];
  for (const id of ctx.index.query(inflate({ minX: p.x, minY: p.y, maxX: p.x, maxY: p.y }, tol))) {
    const e = ctx.index.entity(id)!;
    let d = distanceToEntity(e, p);
    if (e.kind === 'primitive' && (e.value.kind === 'circle' || e.value.kind === 'arc'))
      d = Math.min(d, Math.hypot(e.value.center.x - p.x, e.value.center.y - p.y));
    if (d <= tol) hits.push({ id, d });
  }
  hits.sort((a, b) => a.d - b.d);
  const out: string[] = [];
  for (const h of hits) {
    const owner = ctx.index.owner(h.id) ?? ctx.doc.model.groundBodyId;
    if (!out.includes(owner)) out.push(owner);
  }
  // Inside a part's closed outline (a disc, a gear, a cam, a plate) counts as on the part, so a
  // pivot can go anywhere in it. Smallest enclosing outline first.
  for (const e of enclosing(ctx, p, tol)) if (!out.includes(e)) out.push(e);
  return out;
}

/**
 * The circle or straight line a gear/belt/rack tap means: geometry from the Circle or Line tool,
 * or a pen stroke on a part that is clearly that shape (returned with the fitted geometry to add
 * to the part, ink untouched). A reason in words when there is none.
 */
function driveGeometry(
  ctx: Pick<ToolContext, 'doc' | 'index'>,
  p: Point,
  tol: number,
  want: 'circle' | 'segment',
  /** Ink on the ground counts too (rope pulleys fixed to the frame); gears and racks need parts. */
  ground = false,
): { id: string; add?: Primitive } | string {
  const hit = hitTest(ctx.index, p, tol);
  if (!hit) return 'nothing there.';
  const prim = ctx.doc.sketch.primitives.find((x) => x.id === hit);
  if (prim) {
    if (prim.kind !== want)
      return want === 'circle' ? 'that is not a circle.' : 'that is not a straight line.';
    return prim.ownerBodyId ? { id: prim.id } : 'make it a part first (Make part).';
  }
  const st = ctx.doc.sketch.strokes.find((x) => x.id === hit);
  if (!st) return 'nothing there.';
  if (!st.ownerBodyId && !ground) return 'make it a part first (Make part).';
  // A fitted copy already made from this stroke is used again.
  const made = ctx.doc.sketch.primitives.find((x) => x.kind === want && x.sourceStrokeIds?.includes(st.id));
  if (made) return { id: made.id };
  const fit = fitInk(ctx.doc, st.id);
  if (!fit || fit.kind !== want)
    return want === 'circle'
      ? 'that stroke is not round enough to be a circle.'
      : 'that stroke is not straight enough.';
  // Ground ink's fitted copy belongs to no part: in the world, like other loose geometry.
  const b = st.ownerBodyId ? bodyById(ctx.doc, st.ownerBodyId) : undefined;
  const own = (q: Point) => (b ? worldToLocal(b.pose, q) : q);
  const local =
    fit.kind === 'circle'
      ? { ...fit, center: own(fit.center) }
      : fit.kind === 'segment'
        ? { ...fit, start: own(fit.start), end: own(fit.end) }
        : fit;
  const add = {
    ...local,
    id: ulid(),
    ...(b ? { ownerBodyId: b.id } : {}),
    sourceStrokeIds: [st.id],
    ...(st.layerId ? { layerId: st.layerId } : {}),
  } as Primitive;
  return { id: add.id, add };
}

/** Parts whose closed outline (circle, closed polyline, or a stroke whose ends meet) contains p. */
function enclosing(ctx: Pick<ToolContext, 'doc' | 'index'>, p: Point, tol: number): string[] {
  const found: { owner: string; area: number }[] = [];
  for (const id of ctx.index.query(inflate({ minX: p.x, minY: p.y, maxX: p.x, maxY: p.y }, tol))) {
    const owner = ctx.index.owner(id);
    if (!owner) continue;
    const e = ctx.index.entity(id)!;
    let poly: Point[] | null = null;
    if (e.kind === 'primitive') {
      const q = e.value;
      if (q.kind === 'circle') {
        if (Math.hypot(q.center.x - p.x, q.center.y - p.y) < q.radius)
          found.push({ owner, area: Math.PI * q.radius ** 2 });
        continue;
      }
      if (q.kind === 'polyline' && q.closed) poly = q.points;
    } else {
      const s = e.value.samples;
      const pts: Point[] = [];
      for (let i = 0; i + 1 < s.length; i += SAMPLE_STRIDE) pts.push({ x: s[i]!, y: s[i + 1]! });
      let len = 0;
      for (let i = 1; i < pts.length; i++) len += dist(pts[i - 1]!, pts[i]!);
      if (pts.length > 3 && dist(pts[0]!, pts[pts.length - 1]!) < Math.max(2 * tol, 0.12 * len)) poly = pts;
    }
    if (poly && insidePolygon(p, poly)) {
      let a = 0;
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++)
        a += poly[j]!.x * poly[i]!.y - poly[i]!.x * poly[j]!.y;
      found.push({ owner, area: Math.abs(a) / 2 });
    }
  }
  found.sort((a, b) => a.area - b.area);
  return [...new Set(found.map((f) => f.owner))];
}

/**
 * Where two bodies meet near a tap: ends and centres of geometry from two different bodies
 * (loose ink is ground) within the snap radius of `p`. Hand-drawn ends rarely coincide, so the
 * pin goes midway between the two nearest key points, and it joins exactly those two bodies; at
 * least one must be a part. `scale` widens the radius (2 for a finger). Null when fewer than two
 * bodies have a key point there.
 */
export function meetingPoint(
  ctx: Pick<ToolContext, 'doc' | 'index' | 'snap' | 'view'>,
  p: Point,
  scale = 1,
): { at: Point; pair: [string, string]; others: string[] } | null {
  const radius = ctx.snap.radiusPx * mpp(ctx.view) * scale;
  const ground = ctx.doc.model.groundBodyId;
  const nearest = new Map<string, { point: Point; d: number }>();
  for (const t of snapTargets(ctx.index, p, radius, { endpoints: true, midpoints: false })) {
    const body = ctx.index.owner(t.entityId) ?? ground;
    const d = dist(t.point, p);
    const cur = nearest.get(body);
    if (!cur || d < cur.d) nearest.set(body, { point: t.point, d });
  }
  const ranked = [...nearest].sort((x, y) => x[1].d - y[1].d);
  if (ranked.length < 2) return null;
  const [ia, a] = ranked[0]!;
  const [ib, b] = ranked[1]!;
  if (ia === ground && ib === ground) return null;
  const at = { x: (a.point.x + b.point.x) / 2, y: (a.point.y + b.point.y) / 2 };
  // More ends at the same place (three links meeting at one pin): they join too. Within half
  // the reach of the first two, so a neighbouring joint's ends are not swept in.
  const near = radius / 2;
  const others = ranked
    .slice(2)
    .filter(([, x]) => dist(x.point, at) <= near)
    .map(([id]) => id);
  // Order: ground first when present (as a tap on one part alone).
  return { at, pair: ib === ground ? [ib, ia] : [ia, ib], others };
}

/**
 * Joints between parts (plan §5.4). Pin and weld: one tap where the parts meet (one part alone
 * is joined to the ground). Slider: the part, then the line it slides along. Pin in slot: the
 * pin point, then the slot line. Gears: the two pitch circles. Joints are created assembled.
 */
export class JointTool extends BaseTool {
  /**
   * A joint tap that failed on loose ink: what lies there, to offer making it parts (then the
   * same tap again).
   */
  looseHere: { sample: WorldSample; ids: string[] } | null = null;
  readonly name = 'joint';
  override readonly wantsTap = true;
  private picks: { at: Point; body?: string; prim?: string; add?: Primitive }[] = [];
  /** Rope mode: the stops so far, where each was tapped, and fitted circles to add. */
  private rope: (RopeStopSpec & { tap: Point })[] = [];
  private ropeAdds: Primitive[] = [];

  constructor(public mode: JointMode = 'pin') {
    super();
    this.prompt = this.steps()[0]!;
  }

  private steps(): string[] {
    return JOINT_MODES.find((m) => m.mode === this.mode)!.steps;
  }

  setMode(mode: JointMode): void {
    this.mode = mode;
    this.reset();
  }

  down(): void {}
  move(): void {}

  override hover(ctx: ToolContext, p: WorldSample): void {
    if (this.mode === 'pin' || this.mode === 'weld') {
      // Show where the pin would go: midway between the ends that meet there.
      const meet = meetingPoint(ctx, wp(p), p.kind === 'touch' ? 2 : 1);
      if (meet) {
        this.snap = { point: meet.at, kind: 'endpoint', entityId: '', role: 'at' };
        return;
      }
    }
    this.snap =
      this.mode === 'pin' ||
      this.mode === 'weld' ||
      ((this.mode === 'slot' || this.mode === 'curved' || this.mode === 'cam') && this.picks.length === 0)
        ? (snapPoint(wp(p), ctx.index, { ...ctx.snap, enabled: true }, mpp(ctx.view)).target ?? null)
        : null;
  }

  up(ctx: ToolContext, p: WorldSample | null, reason: UpReason): void {
    if (!p || reason !== 'up') return;
    const tol = 12 * mpp(ctx.view);
    const ground = ctx.doc.model.groundBodyId;
    this.looseHere = null;
    const fail = (msg: string) => {
      this.picks = [];
      this.preview = null;
      this.prompt = msg;
      // Loose ink under the tap is the usual reason: offer to make it parts.
      const ids = looseAt(ctx, wp(p), tol * (p.kind === 'touch' ? 2 : 1));
      if (ids.length) {
        this.looseHere = { sample: p, ids };
        this.prompt =
          ids.length > 1
            ? 'These lines aren’t parts yet, so they’re fixed like the ground. Make them parts to join them.'
            : 'This line isn’t a part yet, so it’s fixed like the ground. Make it a part to join it.';
      }
    };
    try {
      let result: JointResult | null = null;
      let label = '';
      switch (this.mode) {
        case 'pin':
        case 'weld': {
          const meet = meetingPoint(ctx, wp(p), p.kind === 'touch' ? 2 : 1);
          let at: Point;
          let pair: [string, string];
          let others: string[] = [];
          if (meet) ({ at, pair, others } = meet);
          else {
            at = snapPoint(wp(p), ctx.index, { ...ctx.snap, enabled: true }, mpp(ctx.view)).point;
            const parts = bodiesAt(ctx, at, tol * (p.kind === 'touch' ? 2 : 1)).filter((b) => b !== ground);
            if (!parts.length) return fail('Tap on a part (group ink into a part first with Make part).');
            pair = parts.length >= 2 ? [parts[0]!, parts[1]!] : [ground, parts[0]!];
          }
          const kind = this.mode === 'pin' ? 'revolute' : 'fixed';
          const [a, b] = pair;
          result = pinJointCommand(ctx.doc, { kind, a, b, at });
          label = this.mode === 'pin' ? 'Add pin' : 'Add weld';
          if (others.length) {
            // A compound pin: every further part at this point joins the first part (or the ground).
            let doc = applyCommand(ctx.doc, result.command).doc;
            const commands = [result.command];
            for (const c of others) {
              const r = pinJointCommand(doc, { kind, a, b: c, at });
              commands.push(r.command);
              doc = applyCommand(doc, r.command).doc;
            }
            result = { command: { type: 'batch', commands }, jointId: result.jointId };
            label += ` (${others.length + 2} parts)`;
          }
          break;
        }
        case 'ground': {
          const hit = hitTest(ctx.index, wp(p), tol * (p.kind === 'touch' ? 2 : 1));
          const part = hit ? ctx.index.owner(hit) : undefined;
          if (!part) return fail('Tap a part (loose ink is already ground; group ink with Make part).');
          result = groundPartCommand(ctx.doc, part);
          label = 'Fix to ground';
          break;
        }
        case 'slider':
        case 'slot':
        case 'curved':
        case 'cam': {
          if (this.picks.length === 0) {
            const snapped =
              this.mode !== 'slider'
                ? snapPoint(wp(p), ctx.index, { ...ctx.snap, enabled: true }, mpp(ctx.view))
                : null;
            const at = snapped?.point ?? wp(p);
            // The pin is the part whose end or centre is at the tap (a crank tip lying on a
            // lever's line is the crank's), else the nearest part.
            const keyOwner = snapped?.target ? ctx.index.owner(snapped.target.entityId) : undefined;
            const part = keyOwner ?? bodiesAt(ctx, at, tol).find((b) => b !== ground);
            if (!part) return fail('Tap on a part (group ink into a part first with Make part).');
            this.picks = [{ at, body: part }];
            this.preview = { kind: 'picks', points: [at], lines: [] };
            this.prompt = this.steps()[1]!;
            return;
          }
          const first = this.picks[0]!;
          const hit = hitTest(ctx.index, wp(p), tol);
          if (this.mode === 'curved' || this.mode === 'cam') {
            const cam = this.mode === 'cam';
            const ref = hit
              ? pathRefFor(ctx.doc, hit)
              : cam
                ? "Tap the cam's edge: a closed curve, circle or stroke."
                : 'Tap the slot: a line, arc, circle or stroke.';
            if (typeof ref === 'string') return fail(`${ref} Start again.`);
            if (pathOwner(ctx.doc, ref) === first.body)
              return fail(
                cam
                  ? 'The cam must be another part, not the follower. Start again.'
                  : 'The slot must be on the ground or on another part, not on the moving part. Start again.',
              );
            result = curvedSlotJointCommand(ctx.doc, { pinBody: first.body!, at: first.at, path: ref });
            label = cam ? 'Add cam' : 'Add curved slot';
            break;
          }
          const prim = hit ? ctx.doc.sketch.primitives.find((x) => x.id === hit) : undefined;
          if (prim?.kind !== 'segment')
            return fail('Tap a straight line made with the Line tool. Start again.');
          if (bodyOfGeometry(ctx.doc, prim) === first.body)
            return fail(
              'The line must be on the ground or on another part, not on the moving part. Start again.',
            );
          result =
            this.mode === 'slider'
              ? sliderJointCommand(ctx.doc, { slider: first.body!, guideId: prim.id })
              : slotJointCommand(ctx.doc, { pinBody: first.body!, at: first.at, slotId: prim.id });
          label = this.mode === 'slider' ? 'Add slider' : 'Add pin in slot';
          break;
        }
        case 'rope':
          if (this.ropeTap(ctx, p, tol)) {
            result = this.ropeResult(ctx.doc, false);
            label = 'Add rope';
            break;
          }
          return;
        case 'gear':
        case 'belt':
        case 'crossed':
        case 'rack': {
          // A circle or line from the Circle/Line tools, or a pen stroke on a part that clearly
          // is one (a fitted copy is added to the part; the ink stays).
          const second = this.picks.length > 0;
          const want = this.mode === 'rack' && second ? 'segment' : 'circle';
          const what =
            this.mode === 'gear'
              ? "a gear's circle"
              : this.mode === 'rack'
                ? second
                  ? "the rack's line"
                  : "the pinion's circle"
                : 'a pulley';
          const got = driveGeometry(ctx, wp(p), tol, want);
          if (typeof got === 'string') return fail(`Tap ${what}: ${got}`);
          if (!second) {
            this.picks = [{ at: wp(p), prim: got.id, ...(got.add ? { add: got.add } : {}) }];
            this.preview = { kind: 'picks', points: [wp(p)], lines: [] };
            this.prompt = this.steps()[1]!;
            return;
          }
          const first = this.picks[0]!;
          const adds = [first.add, got.add].filter((x): x is Primitive => !!x);
          const doc = adds.length ? applyCommand(ctx.doc, { type: 'add', primitives: adds }).doc : ctx.doc;
          const a = first.prim!;
          const r =
            this.mode === 'gear'
              ? gearJointCommand(doc, { circleA: a, circleB: got.id })
              : this.mode === 'rack'
                ? rackJointCommand(doc, { circle: a, rackLine: got.id })
                : beltJointCommand(doc, { circleA: a, circleB: got.id, crossed: this.mode === 'crossed' });
          result = adds.length
            ? { ...r, command: { type: 'batch', commands: [{ type: 'add', primitives: adds }, r.command] } }
            : r;
          label =
            this.mode === 'gear'
              ? 'Add gears'
              : this.mode === 'rack'
                ? 'Add rack and pinion'
                : this.mode === 'crossed'
                  ? 'Add crossed belt'
                  : 'Add belt';
          break;
        }
      }
      this.picks = [];
      this.rope = [];
      this.ropeAdds = [];
      this.preview = null;
      this.prompt = this.steps()[0]!;
      if (result) {
        ctx.commit(result.command, label);
        if (this.mode === 'rope') ctx.ropeMade?.(result.jointId);
        if (this.mode === 'cam') ctx.camMade?.(result.jointId);
      }
    } catch (e) {
      if (e instanceof JointError) {
        this.rope = [];
        this.ropeAdds = [];
        return fail(e.message);
      }
      throw e;
    }
  }

  /** Rope stops so far (the UI offers Finish on a drum once the last is a circle). */
  get ropeStops(): readonly RopeStopSpec[] {
    return this.rope;
  }

  /**
   * One rope tap: a circle is a pulley passed on the tapped side (or, first, a drum the rope
   * starts on); anywhere else is an anchor on the part there or the ground. Returns true when the
   * rope is complete (an anchor after the start).
   */
  private ropeTap(ctx: ToolContext, p: WorldSample, tol: number): boolean {
    const at = wp(p);
    const hit = hitTest(ctx.index, at, tol);
    const prim = hit ? ctx.doc.sketch.primitives.find((x) => x.id === hit) : undefined;
    let circle: { prim: Extract<Primitive, { kind: 'circle' }>; add?: Primitive } | null = null;
    if (prim?.kind === 'circle') circle = { prim };
    else if (hit && ctx.doc.sketch.strokes.some((x) => x.id === hit)) {
      const got = driveGeometry(ctx, at, tol, 'circle', true);
      if (typeof got !== 'string') {
        const c = got.add ?? ctx.doc.sketch.primitives.find((x) => x.id === got.id);
        if (c?.kind === 'circle') circle = { prim: c, ...(got.add ? { add: got.add } : {}) };
      }
    }
    const prev = this.rope[this.rope.length - 1];
    if (circle) {
      const body = bodyOfGeometry(ctx.doc, circle.prim);
      const owner = bodyById(ctx.doc, body)!;
      const centre = circle.prim.ownerBodyId
        ? bodyPointToWorld(owner.pose, circle.prim.center.x, circle.prim.center.y)
        : circle.prim.center;
      // The first stop's side, if it is a drum, follows from where the rope leaves it.
      if (this.rope.length === 1 && prev!.drum) prev!.side = startDrumSide(prev!.centre, centre, prev!.tap);
      this.rope.push({
        body,
        centre,
        radius: circle.prim.radius,
        side: prev ? sideFromTap(prev.centre, centre, at) : 'ccw',
        primitiveId: circle.prim.id,
        ...(prev ? {} : { drum: true }),
        tap: at,
      });
      if (circle.add) this.ropeAdds.push(circle.add);
    } else {
      const point = snapPoint(at, ctx.index, { ...ctx.snap, enabled: true }, mpp(ctx.view)).point;
      const body = bodiesAt(ctx, point, tol)[0] ?? ctx.doc.model.groundBodyId;
      if (this.rope.length === 1 && prev!.drum) prev!.side = startDrumSide(prev!.centre, point, prev!.tap);
      this.rope.push({ body, centre: point, radius: 0, side: 'ccw', tap: at });
      if (this.rope.length >= 2) return true;
    }
    this.ropePreview();
    this.prompt = this.steps()[1]!;
    return false;
  }

  /** Draw the route so far. */
  private ropePreview(): void {
    const stops = this.rope.map((s) => ({
      centre: s.centre,
      radius: s.radius,
      sigma: s.side === 'cw' ? -1 : 1,
      drum: !!s.drum,
    }));
    const shape = stops.length >= 2 ? ropeShape(stops) : null;
    const lines: { a: Point; b: Point }[] = [];
    if (shape) {
      for (const r of shape.runs) lines.push({ a: r.from, b: r.to });
      for (const a of shape.arcs) {
        const n = Math.max(2, Math.ceil(Math.abs(a.sweep) / 0.2));
        for (let k = 0; k < n; k++) {
          const f0 = a.start + (a.sweep * k) / n;
          const f1 = a.start + (a.sweep * (k + 1)) / n;
          lines.push({
            a: { x: a.centre.x + a.radius * Math.cos(f0), y: a.centre.y + a.radius * Math.sin(f0) },
            b: { x: a.centre.x + a.radius * Math.cos(f1), y: a.centre.y + a.radius * Math.sin(f1) },
          });
        }
      }
    }
    this.preview = { kind: 'picks', points: this.rope.map((s) => s.tap), lines };
  }

  /** The rope as a command; `onDrum` makes the last stop (a circle) a drum it winds on. */
  private ropeResult(doc: ProjectDocument, onDrum: boolean): JointResult {
    const stops: RopeStopSpec[] = this.rope.map(({ tap: _t, ...s }, k) =>
      onDrum && k === this.rope.length - 1 ? { ...s, drum: true } : s,
    );
    const d = this.ropeAdds.length ? applyCommand(doc, { type: 'add', primitives: this.ropeAdds }).doc : doc;
    const r = ropeCommand(d, stops);
    return this.ropeAdds.length
      ? {
          ...r,
          command: { type: 'batch', commands: [{ type: 'add', primitives: this.ropeAdds }, r.command] },
        }
      : r;
  }

  /**
   * Finish the rope on the drum just tapped (the UI's Finish button). Returns the result to commit,
   * or the reason it cannot finish yet.
   */
  finishRopeOnDrum(doc: ProjectDocument): JointResult | string {
    const last = this.rope[this.rope.length - 1];
    if (this.rope.length < 2 || !last || !(last.radius > 0))
      return 'Tap the drum (a circle) the rope winds on, then Finish.';
    try {
      const r = this.ropeResult(doc, true);
      this.reset();
      return r;
    } catch (e) {
      if (e instanceof JointError) return e.message;
      throw e;
    }
  }

  protected override reset(): void {
    super.reset();
    this.picks = [];
    this.rope = [];
    this.ropeAdds = [];
    this.looseHere = null;
    this.prompt = this.steps()[0]!;
  }
}

/** Pick one or more points (snapped), then hand them to a callback (underlay calibration, sweep centre). */
export class PickTool extends BaseTool {
  readonly name = 'pick';
  override readonly wantsTap = true;
  private points: Point[] = [];

  constructor(
    private readonly steps: string[],
    private readonly done: (points: Point[]) => void,
  ) {
    super();
    this.prompt = steps[0] ?? null;
  }

  down(): void {}
  move(): void {}

  up(ctx: ToolContext, p: WorldSample | null, reason: UpReason): void {
    if (!p || reason !== 'up') return;
    const pt = this.snapped(ctx, p);
    this.points.push(pt);
    if (this.points.length >= this.steps.length) {
      const pts = this.points;
      this.points = [];
      this.reset();
      this.done(pts);
      return;
    }
    this.prompt = this.steps[this.points.length] ?? null;
    this.preview = { kind: 'picks', points: [...this.points], lines: [] };
  }

  protected override reset(): void {
    super.reset();
    this.points = [];
    this.prompt = this.steps[0] ?? null;
  }
}

/**
 * Suggestions (ADR-015): a tap picks the suggestion under it (a pin first, then the ink of a
 * suggested part or shape), or clears the pick. Accepting, editing and dismissing are buttons in
 * the UI; the tool never changes the document itself.
 */
export class SuggestTool extends BaseTool {
  readonly name = 'suggest';
  override readonly wantsTap = true;

  constructor(
    private readonly source: () => readonly Suggestion[],
    private readonly pick: (id: string | null) => void,
  ) {
    super();
  }

  down(): void {}
  move(): void {}
  override hover(): void {}

  up(ctx: ToolContext, p: WorldSample | null, reason: UpReason): void {
    if (!p || reason !== 'up') return;
    const at = wp(p);
    const k = mpp(ctx.view);
    const reach = (p.kind === 'touch' ? 24 : 14) * k;
    const list = this.source();
    let best: Suggestion | null = null;
    let bestD = reach;
    for (const s of list) {
      if (s.kind !== 'pin' && s.kind !== 'cam' && s.kind !== 'slide' && s.kind !== 'rack') continue;
      const d = dist(s.at, at);
      if (d < bestD) ((best = s), (bestD = d));
    }
    if (!best) {
      const hit = hitTest(ctx.index, at, reach);
      if (hit)
        best =
          list.find(
            (s) =>
              ((s.kind === 'gear' || s.kind === 'belt') && s.wheels.includes(hit)) ||
              (s.kind === 'belt' && s.lines.includes(hit)) ||
              (s.kind === 'rack' && (s.wheel === hit || s.rack === hit)) ||
              (s.kind === 'cam' && (s.cam === hit || s.follower === hit)) ||
              (s.kind === 'slide' && (s.slider === hit || s.guide === hit)),
          ) ??
          list.find(
            (s) => (s.kind === 'part' && s.itemIds.includes(hit)) || (s.kind === 'shape' && s.itemId === hit),
          ) ??
          null;
    }
    this.pick(best?.id ?? null);
  }
}

export function createTool(name: ToolName): Tool {
  switch (name) {
    case 'select':
      return new SelectTool();
    case 'pen':
      return new PenTool();
    case 'line':
      return new LineTool();
    case 'circle':
      return new CircleTool();
    case 'arc':
      return new ArcTool();
    case 'erase':
      return new EraseTool();
    case 'calibrate':
      return new CalibrateTool();
    case 'measure':
      return new MeasureTool();
    case 'joint':
      return new JointTool();
    case 'pick':
      throw new Error('pick tools are created with new PickTool(steps, done)');
    case 'suggest':
      throw new Error('the suggest tool is created with new SuggestTool(source, pick)');
  }
}
