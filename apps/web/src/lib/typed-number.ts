import { parseNumber } from '@mechsketch/app-core';

/**
 * The number typed in a field, for `apply` (which returns false when it was refused). Text that
 * is not a number, or a value `check` objects to, is said and the field goes back to `was`: a
 * field never keeps showing something the drawing does not have.
 */
export function applyTyped(
  say: (message: string) => void,
  input: HTMLInputElement,
  was: string,
  apply: (v: number) => boolean | void,
  check: (v: number) => string | null = () => null,
): void {
  const v = parseNumber(input.value);
  const why = v === null ? notANumber(input.value) : check(v);
  if (why) say(why);
  if (why || apply(v!) === false) input.value = was;
}

export function notANumber(text: string): string {
  return text.trim() ? `“${text.trim()}” is not a number.` : 'Enter a number.';
}
