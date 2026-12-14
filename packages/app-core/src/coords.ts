/**
 * Screen ↔ world transforms (plan §8.1, ADR-001).
 *
 * World: metres, x right, y up. Screen: CSS pixels, origin top-left of the viewport, y down.
 * These are the only screen/world conversion functions in the codebase.
 */

export interface ViewTransform {
  /** World point (m) shown at the centre of the viewport. */
  readonly centerX: number;
  readonly centerY: number;
  /** Multiplier on the nominal scale; 1 = 100%. */
  readonly zoom: number;
  /** World metres per CSS pixel at zoom 1 (from the document's ScaleState). */
  readonly metresPerCssPx: number;
  /** Viewport size in CSS pixels. */
  readonly width: number;
  readonly height: number;
}

export interface Point {
  readonly x: number;
  readonly y: number;
}

export const MIN_ZOOM = 0.01;
export const MAX_ZOOM = 1000;

/** CSS pixels per world metre at the current zoom. */
export function pxPerMetre(v: ViewTransform): number {
  return v.zoom / v.metresPerCssPx;
}

export function worldToScreen(v: ViewTransform, x: number, y: number): Point {
  const k = pxPerMetre(v);
  return { x: v.width / 2 + (x - v.centerX) * k, y: v.height / 2 - (y - v.centerY) * k };
}

export function screenToWorld(v: ViewTransform, sx: number, sy: number): Point {
  const k = pxPerMetre(v);
  return { x: v.centerX + (sx - v.width / 2) / k, y: v.centerY - (sy - v.height / 2) / k };
}

/** Convert a world length (m) to CSS pixels at the current zoom. */
export function lengthToScreen(v: ViewTransform, metres: number): number {
  return metres * pxPerMetre(v);
}

/** Pan by a screen-space delta (CSS px): content follows the pointer. */
export function panBy(v: ViewTransform, dxCss: number, dyCss: number): ViewTransform {
  const k = pxPerMetre(v);
  return { ...v, centerX: v.centerX - dxCss / k, centerY: v.centerY + dyCss / k };
}

/** Zoom by `factor` keeping the world point under screen point (sx, sy) fixed. */
export function zoomAbout(v: ViewTransform, sx: number, sy: number, factor: number): ViewTransform {
  const anchor = screenToWorld(v, sx, sy);
  const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, v.zoom * factor));
  const next = { ...v, zoom };
  const moved = screenToWorld(next, sx, sy);
  return { ...next, centerX: v.centerX + (anchor.x - moved.x), centerY: v.centerY + (anchor.y - moved.y) };
}

/** Resize the viewport keeping the world centre fixed. */
export function resize(v: ViewTransform, width: number, height: number): ViewTransform {
  return { ...v, width, height };
}

/**
 * Canvas 2D transform (a, b, c, d, e, f) mapping world metres to device pixels, for
 * `ctx.setTransform(...)`. `dpr` is the device pixel ratio.
 */
export function worldToDeviceMatrix(
  v: ViewTransform,
  dpr: number,
): [number, number, number, number, number, number] {
  const k = pxPerMetre(v) * dpr;
  return [
    k,
    0,
    0,
    -k,
    (v.width / 2 - v.centerX * pxPerMetre(v)) * dpr,
    (v.height / 2 + v.centerY * pxPerMetre(v)) * dpr,
  ];
}

/** A view that fits the world-space box into the viewport with `marginCss` padding. */
export function fitBox(
  v: ViewTransform,
  box: { minX: number; minY: number; maxX: number; maxY: number },
  marginCss = 24,
): ViewTransform {
  const w = Math.max(box.maxX - box.minX, 1e-9);
  const h = Math.max(box.maxY - box.minY, 1e-9);
  const availW = Math.max(v.width - 2 * marginCss, 1);
  const availH = Math.max(v.height - 2 * marginCss, 1);
  const k = Math.min(availW / w, availH / h);
  const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, k * v.metresPerCssPx));
  return { ...v, zoom, centerX: (box.minX + box.maxX) / 2, centerY: (box.minY + box.maxY) / 2 };
}

/** World position of a point given in a body's local frame, for a body at `pose`. */
export function bodyPointToWorld(
  pose: { x: number; y: number; theta: number },
  px: number,
  py: number,
): Point {
  const c = Math.cos(pose.theta);
  const s = Math.sin(pose.theta);
  return { x: pose.x + c * px - s * py, y: pose.y + s * px + c * py };
}

/**
 * Rescale a view about a world point so content scaled by `factor` about `origin` (calibration)
 * keeps its screen position: the centre moves with the content and the nominal scale follows.
 */
export function scaleView(v: ViewTransform, origin: Point, factor: number): ViewTransform {
  return {
    ...v,
    centerX: origin.x + (v.centerX - origin.x) * factor,
    centerY: origin.y + (v.centerY - origin.y) * factor,
    metresPerCssPx: v.metresPerCssPx * factor,
  };
}

/** Follow content that was scaled about `origin` by `factor` and then moved by `offset`. */
export function applyViewHint(
  v: ViewTransform,
  h: { origin: Point; factor: number; offset?: Point },
): ViewTransform {
  const s = scaleView(v, h.origin, h.factor);
  return h.offset ? { ...s, centerX: s.centerX + h.offset.x, centerY: s.centerY + h.offset.y } : s;
}
