/** Live readouts for the active tool (plan §6.3). Values SI; formatting via units.ts. */

import type { UnitSettings } from '@mechsketch/schema';
import type { Point } from './coords.ts';
import { formatAngle, formatLength } from './units.ts';

export type Readout =
  | { kind: 'line'; length: number; dx: number; dy: number; angle: number }
  | { kind: 'freehand'; chord: number; dx: number; dy: number }
  | { kind: 'circle'; radius: number }
  | { kind: 'arc'; radius: number; sweep: number }
  | { kind: 'point'; x: number; y: number }
  | { kind: 'angle'; angle: number }
  | { kind: 'move'; dx: number; dy: number; rotation: number }
  | { kind: 'clearance'; distance: number; overlap: boolean };

export function lineReadout(a: Point, b: Point): Readout {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  return { kind: 'line', length: Math.hypot(dx, dy), dx, dy, angle: Math.atan2(dy, dx) };
}

export function freehandReadout(a: Point, b: Point): Readout {
  return { kind: 'freehand', chord: Math.hypot(b.x - a.x, b.y - a.y), dx: b.x - a.x, dy: b.y - a.y };
}

export interface ReadoutField {
  label: string;
  value: string;
}

/** Fields for the readout chip, e.g. L 42.3 mm · Δx 30.1 · Δy 29.7 · 44.6°. */
export function readoutFields(r: Readout, u: UnitSettings, approximate: boolean): ReadoutField[] {
  const L = (m: number, unit = true) => formatLength(m, u, { approximate, unit });
  const A = (t: number) => formatAngle(t, u);
  switch (r.kind) {
    case 'line':
      return [
        { label: 'L', value: L(r.length) },
        { label: 'Δx', value: L(r.dx, false) },
        { label: 'Δy', value: L(r.dy, false) },
        { label: '∠', value: A(r.angle) },
      ];
    case 'freehand':
      return [
        { label: 'chord', value: L(r.chord) },
        { label: 'Δx', value: L(r.dx, false) },
        { label: 'Δy', value: L(r.dy, false) },
      ];
    case 'circle':
      return [
        { label: 'R', value: L(r.radius) },
        { label: 'Ø', value: L(2 * r.radius) },
      ];
    case 'arc':
      return [
        { label: 'R', value: L(r.radius) },
        { label: 'sweep', value: A(r.sweep) },
        { label: 'arc', value: L(Math.abs(r.sweep) * r.radius) },
      ];
    case 'point':
      return [
        { label: 'x', value: L(r.x) },
        { label: 'y', value: L(r.y) },
      ];
    case 'angle':
      return [{ label: '∠', value: A(r.angle) }];
    case 'move':
      return [
        { label: 'Δx', value: L(r.dx) },
        { label: 'Δy', value: L(r.dy) },
        { label: '⟲', value: A(r.rotation) },
      ];
    case 'clearance':
      return [{ label: 'clearance', value: r.overlap ? 'overlap' : L(r.distance) }];
  }
}
