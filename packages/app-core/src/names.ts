/** Names the app makes up: within the format's limits, and not one that is already in use. */
import type { ProjectDocument } from '@mechsketch/schema';

/** Longest name of a part, measurement, motion or layer. */
export const NAME_MAX = 100;
/** Longest title of a sketch (and name of an image). */
export const TITLE_MAX = 200;

/**
 * `text` cut to `max` characters. `suffix` is kept whole: a long name gives way to it, so
 * "… (copy)" still says it is one.
 */
export function clampName(text: string, max: number = NAME_MAX, suffix = ''): string {
  const chars = [...text];
  const room = Math.max(0, max - [...suffix].length);
  const body = chars.length <= room ? text : chars.slice(0, room).join('').trimEnd();
  return body + suffix;
}

/** `make(n)` for the first n from `start` that gives a name not in `used`. */
export function freeName(used: Iterable<string>, start: number, make: (n: number) => string): string {
  const taken = new Set(used);
  let n = start;
  while (taken.has(make(n))) n++;
  return make(n);
}

/** A name for a new study, numbered from `start`, that no other study has. */
export function studyName(doc: ProjectDocument, start: number, make: (n: number) => string): string {
  return freeName(
    doc.studies.map((s) => s.name),
    start,
    make,
  );
}
