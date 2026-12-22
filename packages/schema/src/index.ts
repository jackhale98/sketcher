import type { ErrorObject } from 'ajv';
import schema from '../schema/project.v1.schema.json' with { type: 'json' };
import type { ProjectDocument } from './generated/project.ts';
// Precompiled (scripts/generate-validator.mjs): no runtime code generation, CSP-safe, no Ajv in the bundle.
import { validate as validateSchemaFn } from './generated/validate-v1.js';
import { checkIntegrity, type IntegrityIssue } from './integrity.ts';
import { migrateDocument, type RawDocument } from './migrate.ts';
import { repairDocument } from './repair.ts';

export type * from './generated/project.ts';
export { checkChange } from './change.ts';
export type { ChangeProblem } from './change.ts';
export { checkIntegrity } from './integrity.ts';
export type { IntegrityIssue, IntegrityReport } from './integrity.ts';
export { schema as projectSchemaV1 };
export { SCHEMA_VERSION } from './constants.ts';
export { MIGRATIONS, migrateDocument } from './migrate.ts';
export type { Migration, MigrationResult, RawDocument } from './migrate.ts';

export interface ValidationResult {
  ok: boolean;
  /** Schema errors (shape) — when present, integrity is not checked. */
  schemaErrors: ErrorObject[];
  /** Referential integrity errors. */
  integrityErrors: IntegrityIssue[];
  /** Measurements with dangling references (a warning, not an error). */
  brokenMeasurementIds: string[];
  document?: ProjectDocument;
}

/** Validate an unknown value as a v1 project document: schema first, then integrity. */
export function validateDocument(value: unknown): ValidationResult {
  if (!validateSchemaFn(value)) {
    return {
      ok: false,
      schemaErrors: [...(validateSchemaFn.errors ?? [])],
      integrityErrors: [],
      brokenMeasurementIds: [],
    };
  }
  const report = checkIntegrity(value);
  return {
    ok: report.errors.length === 0,
    schemaErrors: [],
    integrityErrors: report.errors,
    brokenMeasurementIds: report.brokenMeasurementIds,
    document: value,
  };
}

/** One-line human summary of a failed validation, for logs and UI. */
export function describeValidation(r: ValidationResult): string {
  if (r.ok) return 'valid';
  if (r.schemaErrors.length > 0) {
    return r.schemaErrors
      .slice(0, 5)
      .map((e) => `${e.instancePath || '/'} ${e.message ?? ''}`.trim())
      .join('; ');
  }
  return r.integrityErrors
    .slice(0, 5)
    .map((e) => `${e.path} ${e.message}`)
    .join('; ');
}

export type LoadResult =
  | {
      ok: true;
      document: ProjectDocument;
      from: number;
      migrated: boolean;
      brokenMeasurementIds: string[];
      /** What had to be repaired for it to open, one sentence each; to be shown to the user. */
      repaired?: string[];
    }
  | {
      ok: false;
      /** `newer`: saved by a newer app; the others: damaged or not a sketch. */
      reason: 'not-a-document' | 'newer' | 'no-migration' | 'failed' | 'invalid';
      message: string;
      from?: number;
    };

/**
 * Every way into the app goes through here (ADR-007): migrate the raw document up to the current
 * version, then validate it. A document that fails is repaired where that is safe (repair.ts) and
 * validated again; `repaired` then says what was done. The raw value is never modified, so a
 * failure loses nothing.
 */
export function loadDocument(raw: unknown): LoadResult {
  const m = migrateDocument(raw);
  if (!m.ok) return m.from === undefined ? { ok: false, reason: m.reason, message: m.message } : m;
  let r = validateDocument(m.doc);
  let repaired: string[] = [];
  if (!r.ok) {
    const fix = repairDocument(m.doc as RawDocument);
    if (fix.repaired.length) {
      repaired = fix.repaired;
      r = validateDocument(fix.doc);
    }
  }
  if (!r.ok || !r.document)
    return { ok: false, reason: 'invalid', from: m.from, message: describeValidation(r) };
  return {
    ok: true,
    document: r.document,
    from: m.from,
    migrated: m.migrated,
    brokenMeasurementIds: r.brokenMeasurementIds,
    ...(repaired.length ? { repaired } : {}),
  };
}
