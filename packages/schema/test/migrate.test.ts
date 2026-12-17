import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadDocument, MIGRATIONS, migrateDocument, SCHEMA_VERSION, type Migration } from '../src/index.ts';

/** Migrations between format versions (ADR-007, plan §12, M8 task 4). */

const here = import.meta.dirname;
const read = (p: string) => JSON.parse(readFileSync(p, 'utf8')) as unknown;

describe('the migration runner', () => {
  // A made-up history: v1 → v2 renames a field, v2 → v3 adds one.
  const history: Record<number, Migration> = {
    1: ({ name, ...d }) => ({ ...d, title: name, schemaVersion: 2 }),
    2: (d) => ({ ...d, units: 'mm', schemaVersion: 3 }),
  };

  it('runs every step in order, from the saved version up to the current one', () => {
    const v1 = { schemaVersion: 1, name: 'Crank' };
    const r = migrateDocument(v1, 3, history);
    expect(r).toEqual({
      ok: true,
      doc: { schemaVersion: 3, title: 'Crank', units: 'mm' },
      from: 1,
      migrated: true,
    });
    expect(migrateDocument({ schemaVersion: 2, title: 'A' }, 3, history)).toMatchObject({
      ok: true,
      from: 2,
      doc: { schemaVersion: 3, title: 'A', units: 'mm' },
    });
  });

  it('never changes the original, even when a step does', () => {
    const v1 = { schemaVersion: 1, name: 'Crank', parts: [{ id: 'a' }] };
    const before = structuredClone(v1);
    const rude: Record<number, Migration> = {
      1: (d) => {
        (d.parts as { id: string }[])[0]!.id = 'changed';
        return { ...d, schemaVersion: 2 };
      },
    };
    expect(migrateDocument(v1, 2, rude).ok).toBe(true);
    expect(v1).toEqual(before);
  });

  it('passes the current version through untouched', () => {
    const doc = { schemaVersion: 3, title: 'x' };
    const r = migrateDocument(doc, 3, history);
    expect(r).toEqual({ ok: true, doc, from: 3, migrated: false });
  });

  it('says so, and changes nothing, when a document is newer, unversioned, or a step is missing or fails', () => {
    expect(migrateDocument({ schemaVersion: 4 }, 3, history)).toMatchObject({
      ok: false,
      reason: 'newer',
      from: 4,
    });
    expect(migrateDocument({ title: 'no version' }, 3, history)).toMatchObject({
      ok: false,
      reason: 'not-a-document',
    });
    expect(migrateDocument([1, 2], 3, history)).toMatchObject({ ok: false, reason: 'not-a-document' });
    expect(migrateDocument(null, 3, history)).toMatchObject({ ok: false, reason: 'not-a-document' });
    expect(migrateDocument({ schemaVersion: 1.5 }, 3, history)).toMatchObject({
      ok: false,
      reason: 'not-a-document',
    });
    expect(migrateDocument({ schemaVersion: 1 }, 3, { 2: history[2]! })).toMatchObject({
      ok: false,
      reason: 'no-migration',
      from: 1,
    });
    const boom = migrateDocument({ schemaVersion: 1 }, 2, {
      1: () => {
        throw new Error('bad link');
      },
    });
    expect(boom).toMatchObject({ ok: false, reason: 'failed' });
    expect(!boom.ok && boom.message).toContain('bad link');
    expect(migrateDocument({ schemaVersion: 1 }, 2, { 1: (d) => d })).toMatchObject({
      ok: false,
      reason: 'failed',
    });
  });
});

describe('the format history', () => {
  it('has a migration for every step up to the current version', () => {
    for (let v = 1; v < SCHEMA_VERSION; v++)
      expect(MIGRATIONS[v], `migration ${v} → ${v + 1}`).toBeTypeOf('function');
    expect(
      Object.keys(MIGRATIONS)
        .map(Number)
        .every((v) => v >= 1 && v < SCHEMA_VERSION),
    ).toBe(true);
  });

  it('keeps stored files of every version, and each opens in this version', () => {
    for (let v = 1; v <= SCHEMA_VERSION; v++) {
      const dir = join(here, 'fixtures', `v${v}`);
      expect(existsSync(dir), `test/fixtures/v${v}/`).toBe(true);
      const files = readdirSync(dir).filter((f) => f.endsWith('.json'));
      expect(files.length, `files in test/fixtures/v${v}/`).toBeGreaterThan(0);
      for (const f of files) {
        const raw = read(join(dir, f));
        expect((raw as { schemaVersion: number }).schemaVersion, f).toBe(v);
        const r = loadDocument(raw);
        expect(r.ok, `v${v}/${f}: ${r.ok ? '' : r.message}`).toBe(true);
        if (r.ok) expect(r.document.schemaVersion).toBe(SCHEMA_VERSION);
      }
    }
  });

  it('locks each released schema: a change needs a new version, a migration and stored files', () => {
    const lock = read(join(here, 'schema-lock.json')) as Record<string, string>;
    for (let v = 1; v <= SCHEMA_VERSION; v++) {
      const file = join(here, '..', 'schema', `project.v${v}.schema.json`);
      expect(existsSync(file), `schema/project.v${v}.schema.json`).toBe(true);
      const hash = createHash('sha256').update(readFileSync(file)).digest('hex');
      expect(
        hash,
        `schema/project.v${v}.schema.json changed after release. Released formats are a public contract (ADR-007): bump SCHEMA_VERSION, add the new schema, MIGRATIONS[${SCHEMA_VERSION}] and test/fixtures/v${SCHEMA_VERSION + 1}/, and lock the new hash.`,
      ).toBe(lock[String(v)]);
    }
  });
});

describe('loadDocument', () => {
  it('migrates, then validates; an invalid document is reported, not thrown', () => {
    const ok = loadDocument(read(join(here, 'fixtures', 'v1', 'four-bar.json')));
    expect(ok).toMatchObject({ ok: true, from: 1, migrated: false });
    const bad = loadDocument({ schemaVersion: SCHEMA_VERSION, title: 3 });
    expect(bad).toMatchObject({ ok: false, reason: 'invalid' });
    expect(loadDocument({ schemaVersion: SCHEMA_VERSION + 1 })).toMatchObject({ ok: false, reason: 'newer' });
  });
});
