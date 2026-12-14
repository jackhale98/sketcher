import type { ErrorObject } from 'ajv';
import schema from '../schema/project.v1.schema.json' with { type: 'json' };
import type { ProjectDocument } from './generated/project.ts';
// Precompiled (scripts/generate-validator.mjs): no runtime code generation, CSP-safe, no Ajv in the bundle.
import { validate as validateSchemaFn } from './generated/validate-v1.js';
import { checkIntegrity, type IntegrityIssue } from './integrity.ts';

export type * from './generated/project.ts';
export { checkIntegrity } from './integrity.ts';
export type { IntegrityIssue, IntegrityReport } from './integrity.ts';
export { schema as projectSchemaV1 };
export { SCHEMA_VERSION } from './constants.ts';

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
