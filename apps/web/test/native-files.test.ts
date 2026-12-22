import { afterEach, describe, expect, it } from 'vitest';
import {
  listNative,
  nativeFiles,
  readNative,
  saveNative,
  toBase64Content,
  type NativeFileBridge,
} from '../src/lib/native-files.ts';

/** Project files through the Supernote app's bridge (ADR-010, M7 task 7). */

const g = globalThis as { SketcherNative?: unknown };
afterEach(() => delete g.SketcherNative);

const bridge = (over: Partial<NativeFileBridge> = {}): NativeFileBridge => ({
  saveFile: () => JSON.stringify({ ok: true, path: 'EXPORT/Sketcher' }),
  listFiles: () => JSON.stringify({ ok: true, files: [] }),
  readFile: () => JSON.stringify({ ok: true, text: '{}' }),
  ...over,
});

describe('native files', () => {
  it('are offered only by a wrapper that has the file calls', () => {
    expect(nativeFiles()).toBeNull();
    g.SketcherNative = { setInk() {}, inkDone() {} }; // an older wrapper
    expect(nativeFiles()).toBeNull();
    g.SketcherNative = bridge();
    expect(nativeFiles()).not.toBeNull();
  });

  it('sends text and bytes as base64, large files included', () => {
    expect(atob(toBase64Content('Höhe'))).toBe(String.fromCharCode(...new TextEncoder().encode('Höhe')));
    const big = new Uint8Array(200_000).map((_, i) => i % 256);
    const back = Uint8Array.from(atob(toBase64Content(big)), (c) => c.charCodeAt(0));
    expect(back).toEqual(big);
  });

  it('passes the wrapper’s answers and messages through', () => {
    let got = '';
    const b = bridge({
      saveFile: (name, b64) => {
        got = `${name}:${atob(b64)}`;
        return JSON.stringify({ ok: true, path: 'EXPORT/Sketcher' });
      },
    });
    expect(saveNative(b, 'a.json', '{"x":1}', 'S1')).toEqual({ ok: true, path: 'EXPORT/Sketcher' });
    expect(got).toBe('a.json:{"x":1}');
    const denied = bridge({
      saveFile: () =>
        JSON.stringify({ ok: false, error: 'permission', message: 'Allow storage, then export again.' }),
    });
    expect(saveNative(denied, 'a.json', '', 'S1')).toEqual({
      ok: false,
      message: 'Allow storage, then export again.',
    });
    expect(readNative(bridge(), '/x')).toEqual({ ok: true, text: '{}' });
  });

  it('says whose export it is, on the bridge itself, and passes on the name it got', () => {
    const b = bridge({
      saveFileFor(this: unknown, name, _b64, owner) {
        if (this !== b) throw new Error('detached');
        return JSON.stringify({ ok: true, path: 'EXPORT/Sketcher', name: `${owner} ${name}` });
      },
    });
    expect(saveNative(b, 'a.json', '', 'S1')).toEqual({
      ok: true,
      path: 'EXPORT/Sketcher',
      name: 'S1 a.json',
    });
  });

  it('never throws: a broken answer or a thrown call becomes a message', () => {
    expect(listNative(bridge({ listFiles: () => 'not json' }))).toEqual({
      ok: false,
      message: 'Could not list the project files: the app gave no answer.',
    });
    const r = readNative(
      bridge({
        readFile: () => {
          throw new Error('binder died');
        },
      }),
      '/x',
    );
    expect(r).toEqual({ ok: false, message: 'Could not read the file: binder died' });
  });
});
