/**
 * Pointer input semantics (plan §5.2, ADR-006), DOM-free. The UI feeds normalised pointer
 * samples in screen CSS pixels; the router decides what each pointer does:
 *
 * - Pen: always drives the tool. Seeing a pen switches one-finger input to panning ("auto").
 * - Palm rejection: while a pen is down, hovering, or lifted less than 600 ms ago, touch pointers
 *   are ignored; so is a contact wider than 32 px once a pen has been seen. A wrapper that draws
 *   pen ink itself reports the pen with notePen() (the page sees no pen events until the stroke
 *   is handed over). "Two fingers only" ignores single touches altogether.
 * - Touch: one finger drives the tool if fingers draw (setting "always", or "auto" before a pen
 *   is seen), otherwise it pans; a quick tap still reaches tools that want taps (select, pick).
 *   Two fingers always pan and zoom. A second finger turns a finger stroke younger than 300 ms
 *   into a pinch (the stroke is discarded); an older stroke is committed first.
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
  /** Whether the current tool acts on taps (select, pick) even when fingers pan. */
  wantsTap(): boolean;
}

const TAP_SLOP_PX = 8;
const TAP_MAX_MS = 350;
const PINCH_TAKEOVER_MS = 300;
/** Touches this soon after the pen was last down or hovering are the hand resting. */
const PALM_MS = 600;
/** Contacts wider than this are a palm (once a pen has been seen). */
const PALM_SIZE_PX = 32;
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

  private tool: { id: number; kind: PointerKind; t0: number } | null = null;
  private mousePan: { id: number; x: number; y: number } | null = null;
  private touches = new Map<number, Touch>();
  private gesture: 'none' | 'pan1' | 'hold' | 'pinch' = 'none';
  /** When the pen was last down, hovering or lifted (ms), and a wrapper's pen held since. */
  private penAt = -Infinity;
  private penHeldSince: number | null = null;
  private tapCandidate = false;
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
    if (held) this.dropTouches();
  }

  private palm(p: PointerSample): boolean {
    if (this.penHeldSince !== null && p.t - this.penHeldSince < PEN_HELD_MAX_MS) return true;
    if (p.t - this.penAt < PALM_MS) return true;
    return this.penSeen && (p.size ?? 0) > PALM_SIZE_PX;
  }

  private dropTouches(): void {
    if (this.tool?.kind === 'touch') this.endTool(null, 'interrupted');
    for (const id of this.touches.keys()) this.ignored.add(id);
    this.touches.clear();
    this.gesture = 'none';
    this.pinch = null;
    this.tapCandidate = false;
  }

  /** True while a tool gesture is in progress. */
  get toolActive(): boolean {
    return this.tool !== null;
  }

  down(p: PointerSample): void {
    if (p.kind === 'pen') {
      this.penSeen = true;
      this.penAt = p.t;
      if (this.tool?.kind === 'touch') this.endTool(null, 'interrupted');
      for (const id of this.touches.keys()) this.ignored.add(id);
      this.touches.clear();
      this.gesture = 'none';
      this.pinch = null;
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
    if (this.tool?.kind === 'pen' || this.palm(p)) {
      this.ignored.add(p.id); // palm
      return;
    }
    if (this.touches.size >= 2) {
      this.ignored.add(p.id);
      return;
    }
    this.touches.set(p.id, { x: p.x, y: p.y, x0: p.x, y0: p.y, t0: p.t, first: p });
    if (this.touches.size === 1) {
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
      if (p.t - this.tool.t0 < PINCH_TAKEOVER_MS) {
        this.tool = null;
        this.h.toolAbort();
      } else {
        this.endTool(null, 'interrupted');
      }
    }
    this.gesture = 'pinch';
    this.tapCandidate = false;
    this.pinch = this.pinchState();
  }

  move(p: PointerSample, coalesced?: PointerSample[]): void {
    if (p.kind === 'pen') this.penAt = p.t; // drawing or hovering: the hand is near
    if (this.ignored.has(p.id)) return;
    if (this.tool && p.id === this.tool.id) {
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
      const dx = p.x - t.x;
      const dy = p.y - t.y;
      t.x = p.x;
      t.y = p.y;
      if (this.gesture === 'pan1') {
        if (Math.hypot(t.x - t.x0, t.y - t.y0) > TAP_SLOP_PX) this.tapCandidate = false;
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
    if (this.gesture === 'pan1') {
      if (this.tapCandidate && p.t - t.t0 <= TAP_MAX_MS && this.h.wantsTap()) {
        this.h.toolDown(t.first);
        this.h.toolUp({ ...p, x: t.x0, y: t.y0 }, 'up');
      }
      this.gesture = 'none';
    } else if (this.gesture === 'hold') {
      this.gesture = 'none';
    } else if (this.gesture === 'pinch') {
      // One finger left: continue as a pan with it (never as a tap or a stroke).
      this.pinch = null;
      this.gesture = this.touches.size === 1 ? (this.fingerMode === 'two' ? 'hold' : 'pan1') : 'none';
      this.tapCandidate = false;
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
    if (this.touches.delete(p.id)) {
      this.tapCandidate = false;
      this.pinch = null;
      this.gesture = this.touches.size === 1 ? (this.fingerMode === 'two' ? 'hold' : 'pan1') : 'none';
    }
  }

  /** The page was hidden or the app backgrounded: end everything, committing tool work. */
  interrupt(): void {
    if (this.tool) this.endTool(null, 'cancel');
    this.mousePan = null;
    this.touches.clear();
    this.ignored.clear();
    this.gesture = 'none';
    this.pinch = null;
  }

  private startTool(p: PointerSample): void {
    this.tool = { id: p.id, kind: p.kind, t0: p.t };
    this.h.toolDown(p);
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
