import { describe, expect, it } from 'vitest';
import {
  DEFAULT_UNITS,
  formatAngle,
  formatLength,
  metresToUnit,
  parseNumber,
  unitToMetres,
  wrapAngle,
} from '../src/units.ts';

describe('units', () => {
  it('formats lengths in the display unit and precision', () => {
    expect(formatLength(0.0423, DEFAULT_UNITS)).toBe('42.3 mm');
    expect(formatLength(0.0423, { ...DEFAULT_UNITS, length: 'cm', lengthPrecision: 2 })).toBe('4.23 cm');
    expect(formatLength(0.0254, { ...DEFAULT_UNITS, length: 'in', lengthPrecision: 3 })).toBe('1.000 in');
    expect(formatLength(1.5, { ...DEFAULT_UNITS, length: 'm', lengthPrecision: 0 })).toBe('2 m');
  });

  it("prefixes '~' when approximate (uncalibrated)", () => {
    expect(formatLength(0.0423, DEFAULT_UNITS, { approximate: true })).toBe('~42.3 mm');
  });

  it('uses a true minus sign and never shows negative zero', () => {
    expect(formatLength(-0.0123, DEFAULT_UNITS)).toBe('−12.3 mm');
    expect(formatLength(-0.00001, DEFAULT_UNITS)).toBe('0.0 mm');
  });

  it('formats angles', () => {
    expect(formatAngle(Math.PI / 4, DEFAULT_UNITS)).toBe('45.0°');
    expect(formatAngle(1, { ...DEFAULT_UNITS, angle: 'rad', anglePrecision: 3 })).toBe('1.000 rad');
  });

  it('shows a dash for non-finite values instead of NaN', () => {
    expect(formatLength(Number.NaN, DEFAULT_UNITS)).toBe('—');
    expect(formatAngle(Infinity, DEFAULT_UNITS)).toBe('—');
  });

  it('converts units without changing stored SI values', () => {
    expect(metresToUnit(0.0254, 'in')).toBeCloseTo(1, 12);
    expect(unitToMetres(60, 'mm')).toBeCloseTo(0.06, 15);
  });

  it('wraps angles to (−π, π]', () => {
    expect(wrapAngle(3 * Math.PI)).toBeCloseTo(Math.PI, 12);
    expect(wrapAngle(-Math.PI)).toBeCloseTo(Math.PI, 12);
    expect(wrapAngle(-0.5)).toBeCloseTo(-0.5, 15);
  });
});

describe('parseNumber', () => {
  it('reads either decimal mark, either minus sign, exponents and surrounding space', () => {
    const cases: [string, number][] = [
      ['12', 12],
      [' 12.5 ', 12.5],
      ['12,5', 12.5],
      ['.5', 0.5],
      [',5', 0.5],
      ['5.', 5],
      ['-3', -3],
      ['\u22123,25', -3.25],
      ['+4', 4],
      ['1e-3', 0.001],
      ['1,5E\u22122', 0.015],
      ['\u00a07\u00a0', 7],
      ['1.234', 1.234],
    ];
    for (const [text, v] of cases) expect(parseNumber(text), text).toBe(v);
    expect(Object.is(parseNumber('-0'), 0)).toBe(true);
  });

  it('is null for anything else, never a part of it', () => {
    for (const text of [
      '',
      ' ',
      '45deg',
      '12 mm',
      '1,234.5',
      '1.234,5',
      '1 000',
      '--1',
      '-',
      '.',
      'e5',
      '1e',
      '1e999',
      'NaN',
      'Infinity',
      '0x10',
      '1/2',
    ])
      expect(parseNumber(text), text).toBeNull();
  });

  it('reads back what formatLength writes', () => {
    const s = formatLength(-0.0423, DEFAULT_UNITS, { unit: false });
    expect(parseNumber(s)).toBe(-42.3);
  });
});
