import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { studyCsv } from '../src/export-csv.ts';
import { SOLVER_TOLERANCES } from '../src/solver/tolerances.ts';
import type { StudyResult } from '../src/study.ts';
import { sweepFixture as sweep } from './helpers.ts';

/** RFC 4180 parse (quoted fields, doubled quotes, CRLF), enough to read back what we write. */
function parse(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let f = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (q) {
      if (c === '"' && text[i + 1] === '"') ((f += '"'), i++);
      else if (c === '"') q = false;
      else f += c;
    } else if (c === '"') q = true;
    else if (c === ',') (row.push(f), (f = ''));
    else if (c === '\r') continue;
    else if (c === '\n') (row.push(f), rows.push(row), (row = []), (f = ''));
    else f += c;
  }
  return rows;
}

const INFO = { appVersion: '0.5.0', commit: 'abc1234', exportedAt: '2026-12-15T10:00:00.000Z' };

describe('CSV probe export (ADR-011)', () => {
  it('header block, units in the column names, one row per sample, values in display units', () => {
    const { d, study, r } = sweep();
    const text = studyCsv(d, study, r, INFO);
    const lines = text.split('\r\n');
    const head = lines.filter((l) => l.startsWith('# '));
    for (const k of ['units', 'scale', 'freehand tolerance', 'solver tolerances', 'app version', 'study'])
      expect(head.some((l) => l.startsWith(`# ${k}: `))).toBe(true);
    expect(head.find((l) => l.startsWith('# app version'))).toContain('0.5.0 (abc1234)');
    expect(head.find((l) => l.startsWith('# scale'))).toContain('approximate');
    const rows = parse(lines.filter((l) => !l.startsWith('#')).join('\r\n'));
    const [cols, ...data] = rows;
    expect(cols!.slice(0, 5)).toEqual(['sample', 'parameter', 'input travel (mm)', 'status', 'valid']);
    expect(cols).toContain('Pin to bar (mm)');
    expect(cols).toContain('Centre y (mm)');
    expect(cols).toContain('Pin angle (°)');
    expect(data).toHaveLength(11);
    for (const row of data) expect(row).toHaveLength(cols!.length);
    const y = cols!.indexOf('Centre y (mm)');
    const gap = cols!.indexOf('Pin to bar (mm)');
    data.forEach((row, i) => {
      expect(Number(row[y])).toBeCloseTo(i, 9);
      expect(Number(row[gap])).toBeCloseTo(15 - i, 1);
      expect(row.slice(3, 5)).toEqual(['valid', '1']);
    });
  });

  it('an unsolved sample is empty cells with valid 0; one outside a range keeps its values', () => {
    const { d, study, r: r0, m, p } = sweep();
    const unsolved = { id: m.id, broken: false, reason: 'unsolved sample', scalar: null, status: null };
    const r: StudyResult = {
      ...r0,
      codes: r0.codes.map((c, i) => (i === 3 ? 2 : i === 4 ? 1 : c)),
      valid: r0.valid.map((v, i) => (i === 3 || i === 4 ? false : v)),
      frames: r0.frames.map((f, i) => (i === 3 ? null : f)),
      probes: new Map(
        [...r0.probes].map(([id, list]) => [id, list.map((e, i) => (i === 3 ? { ...unsolved, id } : e))]),
      ),
    };
    void p;
    const rows = parse(
      studyCsv(d, study, r, INFO)
        .split('\r\n')
        .filter((l) => !l.startsWith('#'))
        .join('\r\n'),
    );
    const [cols, ...data] = rows;
    const first = cols!.indexOf('valid') + 1;
    expect(data[3]!.slice(3, first)).toEqual(['not solved', '0']);
    expect(data[3]!.slice(first).every((x) => x === '')).toBe(true);
    expect(data[4]!.slice(3, first)).toEqual(['outside a joint range', '0']);
    expect(data[4]!.slice(first).every((x) => x !== '')).toBe(true);
  });

  it('quotes fields that hold commas or quotes', () => {
    const { d, study, r } = sweep();
    const text = studyCsv(d, study, r, INFO);
    expect(text).toContain('# document: Pin, "test", bar');
  });
});

describe('solver tolerance mirror', () => {
  it('matches the guarded Rust defaults', () => {
    const rs = readFileSync(
      new URL('../../../crates/kinematics-core/src/tolerances.rs', import.meta.url),
      'utf8',
    );
    const v = (k: string) => Number(new RegExp(`${k}:\\s*([0-9.e-]+)`).exec(rs)![1]);
    expect(SOLVER_TOLERANCES).toEqual({
      residualTol: v('residual_tol'),
      rankRelTol: v('rank_rel_tol'),
      limitTol: v('limit_tol'),
      rateTol: v('rate_tol'),
      maxIterations: v('max_iterations'),
    });
  });
});

describe('names that a spreadsheet would run as formulas', () => {
  it('are written as text, in the column heads and in the comment lines; numbers stay numbers', () => {
    const { d, study, r } = sweep();
    const evil = '=HYPERLINK("http://x","y")';
    const doc = {
      ...d,
      title: `Plan, ${evil}`,
      measurements: d.measurements.map((m, i) => ({ ...m, name: ['+1', evil][i] ?? '@x' })),
    };
    const lines = studyCsv(doc, study, r, INFO).split('\r\n');
    expect(lines).toContain(`# document: Plan,' ${evil}`);
    const [heads, first] = parse(lines.filter((l) => !l.startsWith('#')).join('\r\n'));
    for (const h of heads!) expect(h).not.toMatch(/^\s*[=+\-@]/);
    expect(heads!.some((h) => h.startsWith("'=HYPERLINK"))).toBe(true);
    for (const c of first!.filter((x) => x.startsWith('-'))) expect(Number(c)).toBeLessThan(0);
  });
});
