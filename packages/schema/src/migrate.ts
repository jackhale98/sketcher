/**
 * Migrations between versions of the project format (ADR-007, plan §12). Every load runs a raw
 * document through `migrateDocument` and only then validates it, so a file or a stored sketch
 * from an older version of the app opens in this one.
 *
 * A version bump of `project.v{N}.schema.json` must add `MIGRATIONS[N]`, a pure function from a
 * version N document to a version N+1 one, and stored version N files under
 * `test/fixtures/v{N}/` that the test suite migrates and validates. The schema lock test fails
 * until all three are there.
 */
import { SCHEMA_VERSION } from './constants.ts';

/** A raw document: whatever JSON was read, not yet validated. */
export type RawDocument = Record<string, unknown>;

/** Version N to N + 1. Must not modify its input (it is handed a copy anyway). */
export type Migration = (doc: RawDocument) => RawDocument;

/** `MIGRATIONS[n]` takes a version n document to version n + 1. None yet: version 1 is the first. */
export const MIGRATIONS: Readonly<Record<number, Migration>> = Object.freeze({});

export type MigrationResult =
  | {
      ok: true;
      /** The document at the current version, still to be validated. */
      doc: unknown;
      /** The version it was saved at. */
      from: number;
      /** True when any migration ran. */
      migrated: boolean;
    }
  | {
      ok: false;
      reason: 'not-a-document' | 'newer' | 'no-migration' | 'failed';
      /** For people: why it cannot be opened. */
      message: string;
      from?: number;
    };

/**
 * Bring a raw document up to `target` (the current version). The input is never modified: the
 * caller keeps the original, so a failure loses nothing (§12). Validation is the caller's next step.
 */
export function migrateDocument(
  raw: unknown,
  target: number = SCHEMA_VERSION,
  migrations: Readonly<Record<number, Migration>> = MIGRATIONS,
): MigrationResult {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw))
    return {
      ok: false,
      reason: 'not-a-document',
      message: 'It is not a sketch: there is no document in it.',
    };
  const from = (raw as { schemaVersion?: unknown }).schemaVersion;
  if (typeof from !== 'number' || !Number.isInteger(from) || from < 1)
    return {
      ok: false,
      reason: 'not-a-document',
      message: 'It is not a sketch from this app: it has no format version.',
    };
  if (from > target)
    return {
      ok: false,
      reason: 'newer',
      from,
      message: `It was saved by a newer version of the app (format ${from}; this one reads up to ${target}). Update the app to open it.`,
    };
  if (from === target) return { ok: true, doc: raw, from, migrated: false };
  // A deep copy (documents are plain JSON; no DOM or Node needed to type-check this package).
  let doc = JSON.parse(JSON.stringify(raw)) as RawDocument;
  for (let v = from; v < target; v++) {
    const step = migrations[v];
    if (!step)
      return {
        ok: false,
        reason: 'no-migration',
        from,
        message: `There is no way from format ${v} to ${v + 1} in this version of the app.`,
      };
    try {
      doc = step(doc);
    } catch (e) {
      return {
        ok: false,
        reason: 'failed',
        from,
        message: `Updating it from format ${v} to ${v + 1} failed: ${e instanceof Error ? e.message : String(e)}`,
      };
    }
    if (doc.schemaVersion !== v + 1)
      return {
        ok: false,
        reason: 'failed',
        from,
        message: `Updating it from format ${v} did not give format ${v + 1}.`,
      };
  }
  return { ok: true, doc, from, migrated: true };
}
