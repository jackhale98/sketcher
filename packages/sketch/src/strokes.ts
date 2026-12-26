/**
 * Stroke samples (schema `sampleLayout: "x,y,t,p"`): x, y in metres, t in ms since stroke start,
 * p pressure 0..1 or −1 when the device gave none. Raw samples are never modified (plan §10).
 */
import type { Stroke } from '@mechsketch/schema';
import { getStroke } from 'perfect-freehand';

export const SAMPLE_STRIDE = 4;
export const NO_PRESSURE = -1;

export interface Sample {
  x: number;
  y: number;
  t: number;
  p: number;
}

/** The pressure a device without a sensor reports while the pointer is down (Pointer Events). */
const DEFAULT_PRESSURE = 0.5;

/**
 * Accumulates raw samples for a stroke in progress. Whether the device senses pressure shows in
 * the first value other than 0 and 0.5, which need not be the first sample (Apple Pencil can
 * start at 0): until then samples read as no pressure, then the values reported so far go in.
 */
export class StrokeBuilder {
  readonly samples: number[] = [];
  private pressures: number[] | null = [];
  private t0: number | null = null;
  private lastX = NaN;
  private lastY = NaN;

  /** `pen`: whether the pointer can report pressure (mice and fingers report meaningless values). */
  constructor(private readonly pen: boolean) {}

  /** Append one sample; `time` is an absolute timestamp (ms). Exact repeats are skipped. */
  add(x: number, y: number, time: number, pressure: number): void {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (x === this.lastX && y === this.lastY) return;
    if (this.t0 === null) this.t0 = time;
    const p = this.pen && Number.isFinite(pressure) ? Math.max(0, Math.min(1, pressure)) : NO_PRESSURE;
    if (this.pressures && p > 0 && p !== DEFAULT_PRESSURE) {
      this.pressures.forEach((was, i) => (this.samples[i * SAMPLE_STRIDE + 3] = was));
      this.pressures = null;
    }
    this.pressures?.push(p);
    this.samples.push(x, y, Math.max(0, time - this.t0), this.pressures ? NO_PRESSURE : p);
    this.lastX = x;
    this.lastY = y;
  }

  get count(): number {
    return this.samples.length / SAMPLE_STRIDE;
  }
}

export function sampleCount(s: Pick<Stroke, 'samples'>): number {
  return Math.floor(s.samples.length / SAMPLE_STRIDE);
}

export function sampleAt(s: Pick<Stroke, 'samples'>, i: number): Sample {
  const k = i * SAMPLE_STRIDE;
  return { x: s.samples[k]!, y: s.samples[k + 1]!, t: s.samples[k + 2]!, p: s.samples[k + 3]! };
}

export function* strokePoints(s: Pick<Stroke, 'samples'>): Generator<{ x: number; y: number }> {
  for (let k = 0; k + 1 < s.samples.length; k += SAMPLE_STRIDE)
    yield { x: s.samples[k]!, y: s.samples[k + 1]! };
}

export function strokeHasPressure(samples: readonly number[]): boolean {
  for (let k = 3; k < samples.length; k += SAMPLE_STRIDE) if (samples[k]! >= 0) return true;
  return false;
}

/** First and last sample positions (the chord used for freehand readouts). */
export function strokeChord(
  s: Pick<Stroke, 'samples'>,
): { start: { x: number; y: number }; end: { x: number; y: number } } | null {
  const n = sampleCount(s);
  if (n === 0) return null;
  const a = sampleAt(s, 0);
  const b = sampleAt(s, n - 1);
  return { start: { x: a.x, y: a.y }, end: { x: b.x, y: b.y } };
}

/**
 * Ink outline polygon (world units) for rendering only. Pressure-sensitive when the device
 * reported pressure; otherwise uniform width. A single sample renders as a dot.
 *
 * perfect-freehand assumes pixel-like units (its spacing and smoothing thresholds are absolute),
 * so the outline is computed in units where the pen is 2 units wide, then scaled back to metres.
 */
export function inkOutline(samples: readonly number[], width: number, final = true): number[] {
  const n = Math.floor(samples.length / SAMPLE_STRIDE);
  if (n === 0 || !(width > 0)) return [];
  const k = 2 / width; // metres → pen units
  const ox = samples[0]!;
  const oy = samples[1]!;
  const pressure = strokeHasPressure(samples);
  const pts: [number, number, number][] = [];
  for (let i = 0; i < n; i++) {
    const j = i * SAMPLE_STRIDE;
    pts.push([
      (samples[j]! - ox) * k,
      (samples[j + 1]! - oy) * k,
      pressure ? Math.max(0.05, samples[j + 3]!) : 0.5,
    ]);
  }
  const outline = getStroke(pts, {
    size: 3.2,
    thinning: pressure ? 0.55 : 0,
    smoothing: 0.5,
    streamline: 0.25,
    simulatePressure: false,
    last: final,
    start: { taper: 0, cap: true },
    end: { taper: 0, cap: true },
  });
  const flat: number[] = [];
  for (const [x, y] of outline) flat.push(x! / k + ox, y! / k + oy);
  return flat;
}
