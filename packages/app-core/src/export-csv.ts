/**
 * CSV probe data (ADR-011, plan §11.3): a `# key: value` header block, then one row per sample.
 * Columns: sample, the study parameter, the input coordinate, time (when an input speed is
 * given), status and valid, then every probe series with its unit in the header. Values are in
 * the document's display units (lengths in its length unit, angles in degrees). An unsolved
 * sample has empty cells; a sample outside a joint's range keeps its values with valid = 0.
 */
import type { ProjectDocument, Study } from '@mechsketch/schema';
import { CURVE_TOLERANCE } from './clearance.ts';
import { DEFAULT_STROKE_TOLERANCE } from './measure.ts';
import { sampleTimes, seriesUnit, studySeries } from './probes.ts';
import { SAMPLE_UNSOLVED, SAMPLE_VALID } from './solver/api.ts';
import { SOLVER_TOLERANCES } from './solver/tolerances.ts';
import type { StudyResult } from './study.ts';
import { metresToUnit } from './units.ts';

export interface ExportInfo {
  appVersion: string;
  commit: string;
  /** ISO time of the export. */
  exportedAt: string;
}

/** RFC 4180 field: quoted when it holds a comma, quote or line break. */
function field(s: string): string {
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * A name as a cell: a spreadsheet runs a cell that starts with one of these as a formula, and a
 * project file can come from anyone. The apostrophe is the spreadsheets' own mark for "text".
 */
const plain = (s: string) => (/^\s*[=+\-@]/.test(s) ? `'${s}` : s);

/** A header value on one line. The line is not quoted, so each of its commas starts a cell. */
const one = (s: string) =>
  s
    .replace(/[\r\n]+/g, ' ')
    .split(',')
    .map((cell, i) => (i ? plain(cell) : cell))
    .join(',');

/** Shortest decimal that round-trips at 12 significant digits (no exponent drift for typical values). */
function num(v: number): string {
  return String(Number(v.toPrecision(12)));
}

export function studyCsv(
  doc: ProjectDocument,
  study: Study,
  r: StudyResult,
  info: ExportInfo,
  opts: { speed?: number } = {},
): string {
  const u = doc.units;
  const series = studySeries(doc, study, r, { speed: opts.speed });
  const angle = r.coordinate === 'angle';
  const driver = doc.model.drivers.find((d) => d.id === study.driverIds[0]);
  const law =
    driver?.law.kind === 'linear'
      ? `${num(angle ? (driver.law.start * 180) / Math.PI : metresToUnit(driver.law.start, u.length))} to ${num(angle ? (driver.law.end * 180) / Math.PI : metresToUnit(driver.law.end, u.length))} ${angle ? 'deg' : u.length}`
      : '';
  const hasRates = series.some((s) => s.quantity === 'velocity' || s.quantity === 'angularVelocity');
  const speed = hasRates ? opts.speed : undefined;
  const scale = doc.scale;
  const header: [string, string][] = [
    ['format', 'Mechanical Sketchbook probe data (CSV, ADR-011)'],
    ['document', doc.title],
    ['study', `${study.name} (${study.kind}, ${study.steps + 1} samples${law ? `, input ${law}` : ''})`],
    ['units', `lengths ${u.length}; angles deg; time s`],
    [
      'scale',
      scale.status === 'uncalibrated'
        ? `uncalibrated: lengths are approximate (nominal ${num(scale.nominalMetresPerCssPx * 1000)} mm per px)`
        : scale.status === 'calibrated'
          ? `calibrated from a reference of ${num(metresToUnit(scale.calibration?.realLength ?? 0, u.length))} ${u.length}`
          : 'declared',
    ],
    [
      'rates',
      speed
        ? `velocities and accelerations at a constant input speed of ${angle ? `${num((speed * 60) / (2 * Math.PI))} rpm` : `${num(metresToUnit(speed, u.length))} ${u.length}/s`}`
        : hasRates
          ? 'per unit of input (no input speed given)'
          : 'none (a sweep has no rates)',
    ],
    [
      'freehand tolerance',
      `clearance simplifies strokes to ${num(metresToUnit(DEFAULT_STROKE_TOLERANCE, u.length))} ${u.length} unless a measurement sets its own; curves to ${num(metresToUnit(CURVE_TOLERANCE, u.length))} ${u.length}`,
    ],
    [
      'solver tolerances',
      `residual ${SOLVER_TOLERANCES.residualTol}; rank ${SOLVER_TOLERANCES.rankRelTol}; limit ${SOLVER_TOLERANCES.limitTol}; rate ${SOLVER_TOLERANCES.rateTol}; max iterations ${SOLVER_TOLERANCES.maxIterations}`,
    ],
    ['app version', `${info.appVersion} (${info.commit})`],
    ['schema version', String(doc.schemaVersion)],
    ['exported', info.exportedAt],
    ['status', 'valid = 1 solved and within every joint range; empty cells = not solved'],
  ];
  if (r.stop) header.push(['stopped', one(r.stop.text)]);
  const lines = header.map(([k, v]) => `# ${k}: ${one(v)}`);

  const units = series.map((s) => seriesUnit(s.quantity, u));
  const cols = [
    'sample',
    'parameter',
    angle ? 'input angle (deg)' : `input travel (${u.length})`,
    ...(speed ? ['time (s)'] : []),
    'status',
    'valid',
    ...series.map((s, i) => plain(`${s.label} (${units[i]!.unit})`)),
  ];
  lines.push(cols.map(field).join(','));
  const times = speed ? sampleTimes(r, speed) : [];
  r.params.forEach((p, i) => {
    const code = r.codes[i];
    const status =
      code === SAMPLE_VALID ? 'valid' : code === SAMPLE_UNSOLVED ? 'not solved' : 'outside a joint range';
    const c = r.coords[i] ?? 0;
    const row = [
      String(i),
      num(p),
      num(angle ? (c * 180) / Math.PI : metresToUnit(c, u.length)),
      ...(speed ? [num(times[i]!)] : []),
      status,
      code === SAMPLE_VALID ? '1' : '0',
      ...series.map((s, k) => {
        const v = s.values[i];
        return v === null || v === undefined || !Number.isFinite(v) ? '' : num(v * units[k]!.factor);
      }),
    ];
    lines.push(row.map(field).join(','));
  });
  return lines.join('\r\n') + '\r\n';
}
