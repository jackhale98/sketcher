import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { describeValidation, validateDocument } from '../src/index.ts';

const dir = join(import.meta.dirname, '..', 'examples');
const load = (p: string) => JSON.parse(readFileSync(p, 'utf8')) as unknown;
const files = (sub: string) =>
  readdirSync(join(dir, sub))
    .filter((f) => f.endsWith('.json'))
    .map((f) => [f, join(dir, sub, f)] as const);

describe('valid examples', () => {
  it.each(files('valid'))('%s validates', (_name, path) => {
    const r = validateDocument(load(path));
    expect(r.ok, describeValidation(r)).toBe(true);
  });

  it('reports the dangling measurement in the sweep example as broken, not invalid', () => {
    const r = validateDocument(load(join(dir, 'valid', 'sweep-clearance-underlay.json')));
    expect(r.ok).toBe(true);
    expect(r.brokenMeasurementIds).toHaveLength(1);
  });

  it('four-bar example has no broken measurements', () => {
    const r = validateDocument(load(join(dir, 'valid', 'four-bar.json')));
    expect(r.brokenMeasurementIds).toEqual([]);
  });
});

interface InvalidCase {
  expect: 'schema' | 'integrity';
  reason: string;
  document: unknown;
}

describe('invalid examples', () => {
  it.each(files('invalid'))('%s is rejected at the expected layer', (_name, path) => {
    const c = load(path) as InvalidCase;
    const r = validateDocument(c.document);
    expect(r.ok, c.reason).toBe(false);
    if (c.expect === 'schema') {
      expect(r.schemaErrors.length, c.reason).toBeGreaterThan(0);
    } else {
      expect(r.schemaErrors, `${c.reason}: ${describeValidation(r)}`).toEqual([]);
      expect(r.integrityErrors.length, c.reason).toBeGreaterThan(0);
    }
  });
});
