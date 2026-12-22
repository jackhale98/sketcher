import { describe, expect, it } from 'vitest';
import type { Underlay } from '@mechsketch/schema';
import { ulid } from '../src/ids.ts';
import { projectFileText, readProjectFile } from '../src/project-file.ts';
import { docWith, expectValid, seg } from './helpers.ts';

const INFO = { appVersion: '0.5.0', commit: 'abc1234', exportedAt: '2026-12-15T10:00:00.000Z' };

// A 1×1 transparent PNG.
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

function underlay(blobId: string, name: string): Underlay {
  return {
    id: ulid(),
    name,
    source: { kind: 'blob', blobId, mediaType: 'image/png' },
    imageSize: { width: 1, height: 1 },
    transform: { x: 0, y: 0, theta: 0, metresPerImagePx: 0.001 },
    opacity: 0.5,
    locked: false,
    hidden: false,
  } as Underlay;
}

describe('project file (ADR-007)', () => {
  it('embeds underlays, sorts keys, and reads back to the same document', () => {
    const a = ulid();
    const doc = { ...docWith([], [seg(0, 0, 0.1, 0)]), underlays: [underlay(a, 'Photo')] };
    expectValid(doc);
    const { text, missing } = projectFileText(doc, new Map([[a, PNG]]), INFO);
    expect(missing).toEqual([]);
    expect(text.startsWith('{\n  "schemaVersion": 1,\n  "createdAt"')).toBe(true);
    const r = readProjectFile(text);
    if (!r.ok) throw new Error(r.message);
    expect(JSON.parse(text).exportedBy).toEqual({
      app: 'Mechanical Sketchbook',
      version: '0.5.0',
      commit: 'abc1234',
      exportedAt: INFO.exportedAt,
    });
    expect(r.doc).not.toHaveProperty('exportedBy');
    expect(r.doc.underlays[0]!.source).toEqual({ kind: 'embedded', mediaType: 'image/png', data: PNG });
    expect(r.images).toEqual([{ underlayId: doc.underlays[0]!.id, mediaType: 'image/png', data: PNG }]);
    expect({ ...r.doc, underlays: [] }).toEqual({ ...doc, underlays: [] });
    // Written twice, byte for byte the same.
    expect(projectFileText(r.doc, new Map(), INFO).text).toBe(text);
  });

  it('an underlay whose image is missing is left out and named', () => {
    const doc = { ...docWith(), underlays: [underlay(ulid(), 'Lost scan')] };
    const { text, missing } = projectFileText(doc, new Map(), INFO);
    expect(missing).toEqual(['Lost scan']);
    const r = readProjectFile(text);
    expect(r.ok && r.doc.underlays).toEqual([]);
  });

  it('refuses non-JSON, invalid documents and newer formats with a reason', () => {
    expect(readProjectFile('{')).toMatchObject({
      ok: false,
      message: expect.stringContaining('not valid JSON'),
    });
    expect(readProjectFile('{"schemaVersion":1}')).toMatchObject({
      ok: false,
      message: expect.stringContaining('cannot be opened'),
    });
    expect(readProjectFile('{"schemaVersion":2}')).toMatchObject({
      ok: false,
      message: expect.stringContaining('newer version'),
    });
  });
});

describe('a damaged project file', () => {
  it('opens repaired where that is safe, and says what was repaired', () => {
    const doc = { ...docWith([], [seg(0, 0, 0.1, 0)]), underlays: [underlay(ulid(), 'Photo')] };
    const source = doc.underlays[0]!.source as { blobId: string };
    const { text } = projectFileText(doc, new Map([[source.blobId, PNG]]), INFO);
    const raw = JSON.parse(text);
    raw.underlays[0].transform.theta = null; // NaN, as JSON writes it
    const r = readProjectFile(JSON.stringify(raw));
    if (!r.ok) throw new Error(r.message);
    expectValid(r.doc);
    expect(r.doc.underlays[0]!.transform.theta).toBe(0);
    expect(r.repaired).toEqual(['The rotation of the image “Photo” was not a number; set to 0.']);
    expect(readProjectFile(text)).not.toHaveProperty('repaired');
  });
});
