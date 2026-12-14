// THROWAWAY SPIKE. Shared scene data and the benchmark camera path.

export interface Stroke {
  /** Flat world coordinates (m): x0, y0, x1, y1, … */
  pts: Float64Array;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface View {
  cx: number;
  cy: number;
  /** CSS px per metre. */
  k: number;
  w: number;
  h: number;
}

/** Deterministic PRNG so every run and device draws the same scene. */
function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Handwriting-like random-walk strokes spread over a 1.5 m × 1 m sheet. */
export function makeStrokes(n: number, seed = 42): Stroke[] {
  const rnd = mulberry32(seed);
  const out: Stroke[] = [];
  for (let i = 0; i < n; i++) {
    const len = 20 + Math.floor(rnd() * 60);
    const pts = new Float64Array(len * 2);
    let x = rnd() * 1.5;
    let y = rnd() * 1.0;
    let a = rnd() * Math.PI * 2;
    let minX = x,
      minY = y,
      maxX = x,
      maxY = y;
    for (let j = 0; j < len; j++) {
      a += (rnd() - 0.5) * 0.6;
      x += Math.cos(a) * 0.0008;
      y += Math.sin(a) * 0.0008;
      pts[2 * j] = x;
      pts[2 * j + 1] = y;
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
    out.push({ pts, minX, minY, maxX, maxY });
  }
  return out;
}

/** Camera path: pan across the sheet while zooming in and out (frame t of total). */
export function cameraAt(t: number, total: number, w: number, h: number): View {
  const u = t / total;
  const zoom = 0.35 + 3.5 * (0.5 - 0.5 * Math.cos(u * Math.PI * 4)); // 0.35 … 3.85
  return { cx: 0.2 + 1.1 * u, cy: 0.5 + 0.3 * Math.sin(u * Math.PI * 2), k: 4000 * zoom * 0.25, w, h };
}

export interface Renderer {
  name: string;
  render(v: View): void;
  /** Return the index of the stroke under screen point (sx, sy), or -1. */
  hitTest(v: View, sx: number, sy: number, tolPx: number): number;
  destroy(): void;
}
