/**
 * Pointer input semantics (plan §5.2, ADR-006), DOM-free. The UI feeds normalised pointer
 * samples in screen CSS pixels; the router decides what each pointer does:
 *
 * - Pen: always drives the tool. Seeing a pen switches one-finger input to panning ("auto").
 * - Palm rejection: while a pen is down, hovering, or lifted less than 600 ms ago, touch pointers
 *   are ignored; so is a contact wider than `palmSizePx` once a pen has been seen. Two fingers
 *   landing together near a pen that is not down still pinch (`pinchNearPen`). A hand that landed
 *   just before the pen leaves nothing: its stroke is discarded and its pan or zoom taken back. A
 *   wrapper that draws pen ink itself reports the pen with notePen() (the page sees no pen events
 *   until the stroke is handed over). "Two fingers only" ignores single touches altogether.
 * - Touch: one finger drives the tool if fingers draw (setting "always", or "auto" before a pen
 *   is seen), otherwise it pans; a quick tap still reaches tools that want taps (select, pick).
 *   Two fingers always pan and zoom. The view follows once a finger has moved a few px, so a hand
 *   resting on the screen does not nudge it. A second finger turns a finger stroke younger than
 *   300 ms into a pinch (the stroke is discarded); an older stroke is committed first.
 * - Mouse: left button drives the tool; middle button, or left with Space held, pans. Wheel zoom
 *   is handled by the UI directly with zoomAbout().
 * - Robustness: pointer cancel, lost capture and the page being hidden end the tool gesture with
 *   reason 'cancel' — tools commit what they captured; nothing is silently dropped.
 */

export type PointerKind = 'mouse' | 'pen' | 'touch';
export type FingerMode = 'auto' | 'always' | 'never' | 'two';
export type UpReason = 'up' | 'cancel' | 'interrupted';

export interface PointerSample {
  id: number;
  kind: PointerKind;
  /** Screen CSS px relative to the canvas. */
  x: number;
  y: number;
  /** Event timestamp, ms. */
  t: number;
  pressure: number;
  /** Button that changed (down/up), per Pointer Events. */
  button: number;
  shift?: boolean;
  alt?: boolean;
  meta?: boolean;
  /** Contact size (the larger of width and height), CSS px: a palm is wide. */
  size?: number;
}

export interface RouterHandlers {
  toolDown(p: PointerSample): void;
  toolMove(samples: PointerSample[]): void;
  /** `p` is null when the gesture ended without a final position (cancel, page hidden). */
  toolUp(p: PointerSample | null, reason: UpReason): void;
  /** Discard the gesture in progress (a finger stroke that became a pinch). */
  toolAbort(): void;
  hover(p: PointerSample): void;
  pan(dxCss: number, dyCss: number): void;
  zoom(factor: number, cxCss: number, cyCss: number): void;
  /** Touches start to pan or zoom: remember the view. */
  viewGestureStart(): void;
  /** Those touches were the hand landing before the pen: put the remembered view back. */
  viewGestureUndo(): void;
  /** Whether the current tool acts on taps (select, pick) even when fingers pan. */
  wantsTap(): boolean;
}

const TAP_SLOP_PX = 8;
const TAP_MAX_MS = 350;
const PINCH_TAKEOVER_MS = 300;
/** How far a finger of a pinch moves before the view follows; farther with the pen near. */
const PINCH_SLOP_PX = 4;
const PINCH_NEAR_PEN_SLOP_PX = 12;
/** Two fingers of a pinch land within this time of each other. */
const PINCH_PAIR_MS = 250;
/** Touches this soon after the pen was last down or hovering are the hand resting. */
const PALM_MS = 600;
/** A pen reported down by a wrapper counts as down at most this long (a lost lift). */
const PEN_HELD_MAX_MS = 8_000;

interface Touch {
  x: number;
  y: number;
  x0: number;
  y0: number;
  t0: number;
  first: PointerSample;
}

export class InputRouter {
  penSeen = false;
  fingerMode: FingerMode = 'auto';
  spaceHeld = false;
  /**
   * Contacts wider than this are a palm (once a pen has been seen). Safari on iPad reports a
   * fingertip as 42, 63 or 83 px wide (twice UITouch.majorRadius, which moves in steps).
   */
  palmSizePx = 90;
  /** Whether two fingers landing together pinch while the pen hovers or was just lifted. */
  pinchNearPen = true;

  private tool: { id: number; kind: PointerKind; t0: number } | null = null;
  private mousePan: { id: number; x: number; y: number } | null = null;
  private touches = new Map<number, Touch>();
  private gesture: 'none' | 'pan1' | 'hold' | 'pinch' = 'none';
  /** When the pen was last down, hovering or lifted (ms), and a wrapper's pen held since. */
  private penAt = -Infinity;
  private penHeldSince: number | null = null;
  private tapCandidate = false;
  /** The touches have moved far enough for the view to follow them, and how far that is. */
  private moving = false;
  private slop = TAP_SLOP_PX;
  /** When the touches now down (or cancelled by the system) began to move the view. */
  private viewMovedAt: number | null = null;
  /** The last touch ignored only because the pen was near: maybe the first finger of a pinch. */
  private nearPen: PointerSample | null = null;
  private pinch: { cx: number; cy: number; d: number } | null = null;
  private ignored = new Set<number>();

  constructor(private readonly h: RouterHandlers) {}

  get fingersDraw(): boolean {
    return this.fingerMode === 'always' || (this.fingerMode === 'auto' && !this.penSeen);
  }

  /**
   * A wrapper drawing pen ink itself reports the pen going down (held) and up, so touches meanwhile
   * are taken for the hand. Going down also stops any finger gesture, as a pen down does.
   */
  notePen(t: number, held: boolean): void {
    this.penSeen = true;
    this.penAt = t;
    this.penHeldSince = held ? t : null;
    if (held) this.dropTouches(t);
  }

  /** The pen is down, or the contact is as wide as a palm: never a finger. */
  private palm(p: PointerSample): boolean {
    if (this.tool?.kind === 'pen') return true;
    if (this.penHeldSince !== null && p.t - this.penHeldSince < PEN_HELD_MAX_MS) return true;
    return this.penSeen && (p.size ?? 0) > this.palmSizePx;
  }

  /** The pen landed at `t`: touches are the hand, and what they did just before it is undone. */
  private dropTouches(t: number): void {
    if (this.tool?.kind === 'touch') {
      if (t - this.tool.t0 < PALM_MS) this.abortTool();
      else this.endTool(null, 'interrupted');
    }
    if (this.viewMovedAt !== null && t - this.viewMovedAt < PALM_MS) this.h.viewGestureUndo();
    for (const id of this.touches.keys()) this.ignored.add(id);
    this.touches.clear();
    this.endTouchGesture();
  }

  private endTouchGesture(): void {
    this.gesture = 'none';
    this.pinch = null;
    this.tapCandidate = false;
    this.moving = false;
    this.viewMovedAt = null;
    this.nearPen = null;
  }

  /** True while a tool gesture is in progress. */
  get toolActive(): boolean {
    return this.tool !== null;
  }

  down(p: PointerSample): void {
    if (p.kind === 'pen') {
      this.penSeen = true;
      this.penAt = p.t;
      this.dropTouches(p.t);
      if (this.tool) return; // a second pen: ignore
      this.startTool(p);
      return;
    }
    if (p.kind === 'mouse') {
      if (p.button === 1 || (p.button === 0 && this.spaceHeld)) {
        this.mousePan = { id: p.id, x: p.x, y: p.y };
      } else if (p.button === 0 && !this.tool) {
        this.startTool(p);
      }
      return;
    }
    // touch
    const near = p.t - this.penAt < PALM_MS;
    if (near && this.touches.size >= 2 && !this.moving) this.dropTouches(p.t); // three: the hand
    if (this.palm(p) || this.touches.size >= 2 || (near && !this.pinchNearPen)) {
      this.ignored.add(p.id);
      return;
    }
    if (near && this.touches.size === 0) {
      const first = this.nearPen;
      this.nearPen = p;
      if (!first || !this.ignored.has(first.id) || p.t - first.t >= PINCH_PAIR_MS) {
        this.ignored.add(p.id); // the hand resting, unless a second finger makes it a pinch
        return;
      }
      this.ignored.delete(first.id);
      this.addTouch(first);
    }
    this.addTouch(p);
    if (this.touches.size === 1) {
      this.moving = false;
      this.slop = TAP_SLOP_PX;
      this.viewMovedAt = null;
      if (this.fingersDraw && !this.tool) {
        this.startTool(p);
      } else if (this.fingerMode === 'two') {
        this.gesture = 'hold'; // one finger does nothing; a second makes a pinch
      } else {
        this.gesture = 'pan1';
        this.tapCandidate = true;
      }
      return;
    }
    // Second finger: pinch takes over.
    if (this.tool?.kind === 'touch') {
      if (p.t - this.tool.t0 < PINCH_TAKEOVER_MS) this.abortTool();
      else this.endTool(null, 'interrupted');
    }
    this.gesture = 'pinch';
    this.tapCandidate = false;
    this.pinch = this.pinchState();
    this.settle(near ? PINCH_NEAR_PEN_SLOP_PX : PINCH_SLOP_PX);
  }

  private addTouch(p: PointerSample): void {
    this.touches.set(p.id, { x: p.x, y: p.y, x0: p.x, y0: p.y, t0: p.t, first: p });
  }

  /** The touches down now hold the view still until one of them moves farther than `slop`. */
  private settle(slop: number): void {
    this.moving = false;
    this.slop = slop;
    for (const t of this.touches.values()) {
      t.x0 = t.x;
      t.y0 = t.y;
    }
  }

  /** The finger left of a pinch pans on (never as a tap or a stroke). */
  private afterPinch(): void {
    this.pinch = null;
    this.tapCandidate = false;
    this.gesture = this.touches.size === 1 ? (this.fingerMode === 'two' ? 'hold' : 'pan1') : 'none';
    this.settle(TAP_SLOP_PX);
  }

  move(p: PointerSample, coalesced?: PointerSample[]): void {
    if (p.kind === 'pen') this.penAt = p.t; // drawing or hovering: the hand is near
    if (this.ignored.has(p.id)) return;
    if (this.tool && p.id === this.tool.id) {
      const finger = this.touches.get(p.id);
      if (finger) {
        finger.x = p.x; // where a pinch that takes over starts from
        finger.y = p.y;
      }
      this.h.toolMove(coalesced && coalesced.length > 0 ? coalesced : [p]);
      return;
    }
    if (this.mousePan && p.id === this.mousePan.id) {
      this.h.pan(p.x - this.mousePan.x, p.y - this.mousePan.y);
      this.mousePan.x = p.x;
      this.mousePan.y = p.y;
      return;
    }
    const t = this.touches.get(p.id);
    if (t) {
      const still = !this.moving && Math.hypot(p.x - t.x0, p.y - t.y0) <= this.slop;
      // The first pan makes up for the way the finger went while the view held still.
      const dx = p.x - (this.moving ? t.x : t.x0);
      const dy = p.y - (this.moving ? t.y : t.y0);
      t.x = p.x;
      t.y = p.y;
      if (still || this.gesture === 'hold') return;
      if (!this.moving) {
        this.moving = true;
        this.tapCandidate = false;
        if (this.viewMovedAt === null) {
          this.viewMovedAt = p.t;
          this.h.viewGestureStart();
        }
      }
      if (this.gesture === 'pan1') {
        this.h.pan(dx, dy);
      } else if (this.gesture === 'pinch' && this.pinch) {
        const next = this.pinchState();
        if (next) {
          this.h.pan(next.cx - this.pinch.cx, next.cy - this.pinch.cy);
          if (this.pinch.d > 0 && next.d > 0) this.h.zoom(next.d / this.pinch.d, next.cx, next.cy);
          this.pinch = next;
        }
      }
      return;
    }
    if (p.kind !== 'touch' && !this.tool) this.h.hover(p);
  }

  up(p: PointerSample): void {
    if (p.kind === 'pen') {
      // The page has the pen itself again (a wrapper handed it over): it is up.
      this.penAt = p.t;
      this.penHeldSince = null;
    }
    if (this.ignored.delete(p.id)) return;
    if (this.tool && p.id === this.tool.id) {
      this.endTool(p, 'up');
      this.touches.delete(p.id);
      return;
    }
    if (this.mousePan && p.id === this.mousePan.id) {
      this.mousePan = null;
      return;
    }
    const t = this.touches.get(p.id);
    if (!t) return;
    this.touches.delete(p.id);
    this.viewMovedAt = null; // lifted, not taken away: a finger's own pan or zoom, which stays
    if (this.gesture === 'pan1') {
      if (this.tapCandidate && p.t - t.t0 <= TAP_MAX_MS && this.h.wantsTap()) {
        this.h.toolDown(t.first);
        this.h.toolUp({ ...p, x: t.x0, y: t.y0 }, 'up');
      }
      this.gesture = 'none';
    } else if (this.gesture === 'hold') {
      this.gesture = 'none';
    } else if (this.gesture === 'pinch') {
      this.afterPinch();
    }
  }

  /** pointercancel or lostpointercapture; `t` when the event has one. */
  cancel(p: Pick<PointerSample, 'id'> & { t?: number }): void {
    this.ignored.delete(p.id);
    // A cancelled pen was lifted, or taken over: either way the hand is still there.
    if (p.t !== undefined && this.tool?.kind === 'pen' && this.tool.id === p.id)
      this.penAt = Math.max(this.penAt, p.t);
    if (this.tool && p.id === this.tool.id) {
      this.endTool(null, 'cancel');
      this.touches.delete(p.id);
      return;
    }
    if (this.mousePan?.id === p.id) this.mousePan = null;
    // The system takes the hand's touches away as the pen lands: `viewMovedAt` stays for that.
    if (this.touches.delete(p.id)) this.afterPinch();
  }

  /** The page was hidden or the app backgrounded: end everything, committing tool work. */
  interrupt(): void {
    if (this.tool) this.endTool(null, 'cancel');
    this.mousePan = null;
    this.touches.clear();
    this.ignored.clear();
    this.endTouchGesture();
  }

  private startTool(p: PointerSample): void {
    this.tool = { id: p.id, kind: p.kind, t0: p.t };
    this.h.toolDown(p);
  }

  /** Discard the tool's gesture: it was not meant as one. */
  private abortTool(): void {
    this.tool = null;
    this.h.toolAbort();
  }

  private endTool(p: PointerSample | null, reason: UpReason): void {
    this.tool = null;
    this.h.toolUp(p, reason);
  }

  private pinchState(): { cx: number; cy: number; d: number } | null {
    const ts = [...this.touches.values()];
    if (ts.length < 2) return null;
    const [a, b] = ts as [Touch, Touch];
    return { cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) };
  }
}
