/**
 * Project files in the Android wrapper (ADR-010, M7 task 7). A bare WebView ignores downloads,
 * and the Supernote has no system file browser to answer a file picker, so the wrapper offers
 * the web app three calls on `window.SketcherNative` instead:
 *
 * - `saveFile(name, base64)`: writes the file into the folder Supernote Cloud syncs
 *   (EXPORT/Sketcher) and answers `{ ok: true, path }` or `{ ok: false, error, message }`.
 * - `listFiles()`: the project files in that folder and the ones files arrive in (Document,
 *   INBOX), newest first: `{ ok: true, files: [{ path, name, folder, size, modified }] }`.
 * - `readFile(path)`: one of those files as text: `{ ok: true, text }`.
 *
 * Every answer is JSON text (the bridge passes strings). Nothing here runs in a plain browser.
 */

export interface NativeFileBridge {
  saveFile(name: string, base64: string): string;
  listFiles(): string;
  readFile(path: string): string;
}

export interface NativeFile {
  /** Opaque to the web app: handed back to readFile. */
  path: string;
  name: string;
  /** Where it is on the device, for people: e.g. "EXPORT/Sketcher". */
  folder: string;
  size: number;
  /** ms since 1970. */
  modified: number;
}

type Failure = { ok: false; message: string };
export type SaveResult = { ok: true; path: string } | Failure;
export type ListResult = { ok: true; files: NativeFile[] } | Failure;
export type ReadResult = { ok: true; text: string } | Failure;

/** The wrapper's file calls, when this page runs inside a wrapper that has them. */
export function nativeFiles(): NativeFileBridge | null {
  const b = (globalThis as { SketcherNative?: Partial<NativeFileBridge> }).SketcherNative;
  return b &&
    typeof b.saveFile === 'function' &&
    typeof b.listFiles === 'function' &&
    typeof b.readFile === 'function'
    ? (b as NativeFileBridge)
    : null;
}

function parse<T extends { ok: boolean }>(raw: unknown, what: string): T | Failure {
  try {
    const v = JSON.parse(String(raw)) as T & { message?: unknown };
    if (v && typeof v === 'object' && typeof v.ok === 'boolean') {
      if (v.ok) return v;
      return { ok: false, message: typeof v.message === 'string' ? v.message : `Could not ${what}.` };
    }
  } catch {
    // fall through
  }
  return { ok: false, message: `Could not ${what}: the app gave no answer.` };
}

function call<T extends { ok: boolean }>(f: () => string, what: string): T | Failure {
  try {
    return parse<T>(f(), what);
  } catch (e) {
    return { ok: false, message: `Could not ${what}: ${e instanceof Error ? e.message : String(e)}` };
  }
}

/** Bytes or text as base64, in chunks (no call-stack limit on large files). */
export function toBase64Content(content: string | Uint8Array): string {
  const bytes = typeof content === 'string' ? new TextEncoder().encode(content) : content;
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000)
    s += String.fromCharCode(...bytes.subarray(i, Math.min(i + 0x8000, bytes.length)));
  return btoa(s);
}

export function saveNative(b: NativeFileBridge, name: string, content: string | Uint8Array): SaveResult {
  return call<SaveResult>(() => b.saveFile(name, toBase64Content(content)), 'save the file');
}

export function listNative(b: NativeFileBridge): ListResult {
  return call<ListResult>(() => b.listFiles(), 'list the project files');
}

export function readNative(b: NativeFileBridge, path: string): ReadResult {
  return call<ReadResult>(() => b.readFile(path), 'read the file');
}
