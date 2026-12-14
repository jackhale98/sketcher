/**
 * Display formatting for lengths and angles (plan §8.1, §8.3).
 * Stored values are always SI; only display changes with the unit settings.
 */

import type { UnitSettings } from '@mechsketch/schema';

export const METRES_PER_UNIT: Readonly<Record<UnitSettings['length'], number>> = {
  mm: 0.001,
  cm: 0.01,
  m: 1,
  in: 0.0254,
};

export const DEFAULT_UNITS: UnitSettings = {
  length: 'mm',
  lengthPrecision: 1,
  angle: 'deg',
  anglePrecision: 1,
};

export interface FormatOptions {
  /** Prefix with '~' when the document scale is not calibrated or declared. */
  approximate?: boolean;
  /** Include the unit suffix (default true). */
  unit?: boolean;
}

/** Use U+2212 MINUS SIGN for negatives so columns of tabular figures align. */
function sign(s: string): string {
  return s.startsWith('-') ? `−${s.slice(1)}` : s;
}

function fixed(value: number, decimals: number): string {
  // Avoid "-0.0": round first, then normalise negative zero.
  const r = Number(value.toFixed(decimals));
  return sign((Object.is(r, -0) ? 0 : r).toFixed(decimals));
}

export function metresToUnit(metres: number, unit: UnitSettings['length']): number {
  return metres / METRES_PER_UNIT[unit];
}

export function unitToMetres(value: number, unit: UnitSettings['length']): number {
  return value * METRES_PER_UNIT[unit];
}

export function formatLength(metres: number, u: UnitSettings, opts: FormatOptions = {}): string {
  if (!Number.isFinite(metres)) return '—';
  const body = fixed(metresToUnit(metres, u.length), u.lengthPrecision);
  const suffix = opts.unit === false ? '' : ` ${u.length}`;
  return `${opts.approximate ? '~' : ''}${body}${suffix}`;
}

export function formatAngle(radians: number, u: UnitSettings, opts: FormatOptions = {}): string {
  if (!Number.isFinite(radians)) return '—';
  const v = u.angle === 'deg' ? (radians * 180) / Math.PI : radians;
  const body = fixed(v, u.anglePrecision);
  const suffix = opts.unit === false ? '' : u.angle === 'deg' ? '°' : ' rad';
  return `${opts.approximate ? '~' : ''}${body}${suffix}`;
}

/** Wrap an angle to (−π, π]. */
export function wrapAngle(t: number): number {
  const w = Math.atan2(Math.sin(t), Math.cos(t));
  return w === -Math.PI ? Math.PI : w;
}
