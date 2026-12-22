/**
 * Project files (ADR-007): one self-contained `*.mechsketch.json`, underlay images embedded as
 * base64, keys in a stable order with 2-space indentation so files diff well. Import validates the
 * file and hands back the embedded images so the app can store them as blobs again. The file
 * records the app and time that wrote it (`exportedBy`, ADR-011); it is dropped on import.
 */
import { loadDocument, type ProjectDocument, type Underlay } from '@mechsketch/schema';
import type { ExportInfo } from './export-csv.ts';

/** Keys sorted, `schemaVersion` first; arrays keep their order. */
function stable(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(stable);
  if (v && typeof v === 'object') {
    const keys = Object.keys(v).sort((a, b) =>
      a === 'schemaVersion' ? -1 : b === 'schemaVersion' ? 1 : a < b ? -1 : a > b ? 1 : 0,
    );
    const out: Record<string, unknown> = {};
    for (const k of keys) {
      const x = (v as Record<string, unknown>)[k];
      if (x !== undefined) out[k] = stable(x);
    }
    return out;
  }
  return v;
}

/**
 * The project file's text. `images` maps an underlay blob id to its base64 data; an underlay
 * whose image is missing is left out rather than written with a dangling reference, and named in
 * `missing`.
 */
export function projectFileText(
  doc: ProjectDocument,
  images: ReadonlyMap<string, string>,
  info: ExportInfo,
): { text: string; missing: string[] } {
  const missing: string[] = [];
  const underlays: Underlay[] = [];
  for (const u of doc.underlays) {
    if (u.source.kind === 'embedded') underlays.push(u);
    else {
      const data = images.get(u.source.blobId);
      if (data === undefined) missing.push(u.name ?? u.id);
      else underlays.push({ ...u, source: { kind: 'embedded', mediaType: u.source.mediaType, data } });
    }
  }
  const exportedBy = {
    app: 'Mechanical Sketchbook',
    version: info.appVersion,
    commit: info.commit,
    exportedAt: info.exportedAt,
  };
  return { text: `${JSON.stringify(stable({ ...doc, underlays, exportedBy }), null, 2)}\n`, missing };
}

export type ProjectFileResult =
  | {
      ok: true;
      doc: ProjectDocument;
      images: { underlayId: string; mediaType: string; data: string }[];
      /** What had to be repaired for it to open, one sentence each; to be shown to the user. */
      repaired?: string[];
    }
  | { ok: false; message: string };

/** Read a project file: JSON, then migration to the current format, schema and integrity validation. */
export function readProjectFile(text: string): ProjectFileResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, message: 'This is not a project file: it is not valid JSON.' };
  }
  // Older formats are migrated, then everything is validated (ADR-007).
  const r = loadDocument(raw);
  if (!r.ok)
    return {
      ok: false,
      message:
        r.reason === 'newer'
          ? `This project file was saved by a newer version of the app (format ${r.from}); update the app to open it.`
          : r.reason === 'invalid'
            ? `This project file cannot be opened: ${r.message}`
            : `This project file cannot be opened. ${r.message}`,
    };
  // Where a file came from is the file's, not the sketch's.
  const { exportedBy: _from, ...doc } = r.document;
  void _from;
  const images = doc.underlays.flatMap((u) =>
    u.source.kind === 'embedded'
      ? [{ underlayId: u.id, mediaType: u.source.mediaType, data: u.source.data }]
      : [],
  );
  return { ok: true, doc, images, ...(r.repaired ? { repaired: r.repaired } : {}) };
}
