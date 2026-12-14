// The precompiled validator must agree with a runtime Ajv compile of the same schema.
import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormatsImport from 'ajv-formats';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import schema from '../schema/project.v1.schema.json' with { type: 'json' };
import { validate as standalone } from '../src/generated/validate-v1.js';

const addFormats = ((addFormatsImport as unknown as { default?: unknown }).default ??
  addFormatsImport) as unknown as (ajv: Ajv2020) => Ajv2020;
const ajv = new Ajv2020({ allErrors: true, strict: true, allowUnionTypes: true });
addFormats(ajv);
const runtime = ajv.compile(schema);

const dir = join(import.meta.dirname, '..', 'examples');
const docs: [string, unknown][] = [];
for (const f of readdirSync(join(dir, 'valid')))
  docs.push([f, JSON.parse(readFileSync(join(dir, 'valid', f), 'utf8'))]);
for (const f of readdirSync(join(dir, 'invalid')))
  docs.push([f, JSON.parse(readFileSync(join(dir, 'invalid', f), 'utf8')).document]);

describe('precompiled validator', () => {
  it.each(docs)('%s: same verdict as runtime Ajv', (_n, doc) => {
    expect(standalone(doc)).toBe(runtime(doc));
  });

  it('checks date-time format', () => {
    const d = structuredClone(docs.find(([n]) => n === 'four-bar.json')![1]) as { createdAt: string };
    d.createdAt = 'yesterday';
    expect(standalone(d)).toBe(false);
    expect(runtime(d)).toBe(false);
  });
});
