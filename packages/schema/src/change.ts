/**
 * Checking an edit before it becomes the document: a change that would leave the sketch in a
 * state `loadDocument` refuses must fail at the edit, not at the next start.
 */
import type { ErrorObject } from 'ajv';
import type { Body, ProjectDocument } from './generated/project.ts';
import { validate as validateSchemaFn } from './generated/validate-v1.js';
import { checkIntegrity } from './integrity.ts';

export interface ChangeProblem {
  /** JSON-pointer-like path. For a schema error it is into the changed items, not the document. */
  path: string;
  message: string;
  /** The schema keyword that failed (`maxLength`, `type`…); none for a broken reference. */
  keyword?: string;
  /** The limit of a `maxLength` error. */
  limit?: number;
}

/** Items of `after` that `before` does not have (by identity: documents share what is unchanged). */
function changed<T>(before: readonly T[] | undefined, after: readonly T[] | undefined): T[] {
  if (!after || before === after) return [];
  const b = before ?? [];
  let i = 0;
  while (i < after.length && after[i] === b[i]) i++;
  if (i === after.length) return [];
  const had = new Set(b.slice(i));
  return after.slice(i).filter((x) => !had.has(x));
}

/**
 * The first thing `after` has wrong that `before` had not, or null. The schema is checked on what
 * changed only (a long sketch holds millions of numbers); references are checked on the whole.
 */
export function checkChange(before: ProjectDocument, after: ProjectDocument): ChangeProblem | null {
  const bodies = changed(before.model.bodies, after.model.bodies);
  const slim: unknown = {
    ...after,
    sketch: {
      ...after.sketch,
      strokes: changed(before.sketch.strokes, after.sketch.strokes),
      primitives: changed(before.sketch.primitives, after.sketch.primitives),
    },
    model: {
      ...after.model,
      bodies: (bodies.length ? bodies : after.model.bodies.slice(0, 1)) as [Body, ...Body[]],
      joints: changed(before.model.joints, after.model.joints),
      drivers: changed(before.model.drivers, after.model.drivers),
    },
    measurements: changed(before.measurements, after.measurements),
    studies: changed(before.studies, after.studies),
    underlays: changed(before.underlays, after.underlays),
    ...(after.annotations ? { annotations: changed(before.annotations, after.annotations) } : {}),
    ...(after.layers ? { layers: changed(before.layers, after.layers) } : {}),
  };
  if (!validateSchemaFn(slim)) {
    const errors: ErrorObject[] = validateSchemaFn.errors ?? [];
    // A union reports every variant it tried; the error about a value itself says the most.
    const shape = ['oneOf', 'const', 'unevaluatedProperties', 'additionalProperties', 'required'];
    const e = errors.find((x) => !shape.includes(x.keyword)) ?? errors[0];
    const limit = (e?.params as { limit?: unknown } | undefined)?.limit;
    return {
      path: e?.instancePath || '/',
      message: e?.message ?? 'not a valid document',
      ...(e ? { keyword: e.keyword } : {}),
      ...(typeof limit === 'number' ? { limit } : {}),
    };
  }
  const now = checkIntegrity(after).errors;
  if (!now.length) return null;
  // A document that was already broken stays editable: only what this change broke counts.
  const old = new Set(checkIntegrity(before).errors.map((x) => x.message));
  return now.find((x) => !old.has(x.message)) ?? null;
}
