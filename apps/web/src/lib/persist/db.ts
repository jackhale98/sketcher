/**
 * IndexedDB persistence (ADR-009) via Dexie.
 * - documents: the working copy of each sketch.
 * - snapshots: a ring of recent copies per document (at most one per 2 minutes, last 5 kept),
 *   used when the working copy fails validation.
 * - quarantine: raw documents that failed to load, kept intact for export (plan §12).
 * - meta: current document id and app preferences.
 * - blobs: underlay image files, referenced by underlay `source.blobId`.
 * - trash: deleted sketches, kept for TRASH_DAYS so a delete can be undone (Recently deleted).
 *
 * Several windows can share this storage. Each stored sketch counts its saves (`rev`), and a save
 * from a window that has not seen the latest one is refused (ChangedElsewhere) instead of
 * overwriting it. A page that is going away has no time for a normal save, so it leaves its
 * unsaved document in one write, which the next start puts in place. It is left twice: in meta
 * (`leaving:<window>`), and in localStorage, because WebKit drops what a closing page writes to
 * IndexedDB. localStorage is small, so there the strokes already saved are only named.
 */

import Dexie, { type Table } from 'dexie';
import { clampName, createDocument, TITLE_MAX, ulid } from '@mechsketch/app-core';
import { loadDocument, type ProjectDocument, type Stroke } from '@mechsketch/schema';

interface DocRow {
  id: string;
  doc: ProjectDocument;
  title: string;
  modifiedAt: string;
  /** Counts saves, so a window can tell that another one saved since it last looked. */
  rev?: number;
}
/** What a closing page left unsaved, and the save it was based on (null: never saved). */
interface LeftBehind {
  doc: ProjectDocument;
  seen: number | null;
}
/** The same for localStorage: strokes that are in the save it was based on are given by id. */
interface LeftBrief {
  doc: Omit<ProjectDocument, 'sketch'> & {
    sketch: Omit<ProjectDocument['sketch'], 'strokes'> & { strokes: (Stroke | string)[] };
  };
  seen: number | null;
}
interface SnapshotRow {
  seq?: number;
  docId: string;
  doc: ProjectDocument;
  savedAt: number;
}
interface QuarantineRow {
  seq?: number;
  docId: string;
  raw: unknown;
  reason: string;
  at: string;
}
interface BlobRow {
  id: string;
  /** The image's bytes. (Older rows hold a Blob instead, still read.) */
  data?: ArrayBuffer;
  blob?: Blob;
  type: string;
}
interface TrashRow extends DocRow {
  deletedAt: number;
}
interface MetaRow {
  key: string;
  value: unknown;
}

class SketchDB extends Dexie {
  documents!: Table<DocRow, string>;
  snapshots!: Table<SnapshotRow, number>;
  quarantine!: Table<QuarantineRow, number>;
  meta!: Table<MetaRow, string>;
  blobs!: Table<BlobRow, string>;
  trash!: Table<TrashRow, string>;

  constructor() {
    super('mechsketch');
    this.version(1).stores({
      documents: 'id, modifiedAt',
      snapshots: '++seq, docId, savedAt',
      quarantine: '++seq, docId',
      meta: 'key',
    });
    // v2 (M2): underlay image files.
    this.version(2).stores({ blobs: 'id' });
    // v3: deleted sketches, restorable for a while.
    this.version(3).stores({ trash: 'id, deletedAt' });
  }
}

const SNAPSHOT_EVERY_MS = 2 * 60 * 1000;
const SNAPSHOTS_KEPT = 5;
const LEAVING = 'leaving:';
const LEAVING_BRIEF = 'mechsketch-leaving:';
const CHANNEL = 'mechsketch-saves';

/** Another window saved (or deleted) this sketch since this window last read or wrote it. */
export class ChangedElsewhere extends Error {
  constructor(readonly how: 'changed' | 'deleted') {
    super(`This sketch was ${how} in another window.`);
    this.name = 'ChangedElsewhere';
  }
}

/** A title for a second copy of a sketch, within the title limit. */
export function copyTitle(title: string, note = 'copy'): string {
  return clampName(title, TITLE_MAX, ` (${note})`);
}

/** `doc` with the strokes that `saved` holds too (the same objects) given by id. */
function brief(doc: ProjectDocument, saved: ProjectDocument | undefined): LeftBrief['doc'] {
  const known = new Set(saved?.sketch.strokes);
  return {
    ...doc,
    sketch: { ...doc.sketch, strokes: doc.sketch.strokes.map((s) => (known.has(s) ? s.id : s)) },
  };
}

/** The whole document again, given the stored one (without strokes another window has erased). */
function whole(left: LeftBrief['doc'], stored: ProjectDocument | undefined): ProjectDocument {
  const byId = new Map(stored?.sketch.strokes.map((s) => [s.id, s]));
  const strokes = left.sketch.strokes.flatMap((s) => (typeof s === 'string' ? (byId.get(s) ?? []) : s));
  return { ...left, sketch: { ...left.sketch, strokes } };
}

export interface LoadResult {
  doc: ProjectDocument;
  /** What was put right in a slightly damaged sketch, in words. */
  repaired?: string[];
  /**
   * Set when the stored document could not be opened and a snapshot (or a new document) was used.
   * `newer`: it was saved by a newer version of the app, not damaged.
   */
  recovered?: { reason: string; newer: boolean; from: 'snapshot' | 'new'; snapshotAt?: number };
}

export interface DocSummary {
  id: string;
  title: string;
  modifiedAt: string;
}

export interface TrashSummary extends DocSummary {
  deletedAt: number;
}

/** Deleted sketches are kept this long, then removed for good. */
export const TRASH_DAYS = 30;

export class Store {
  private db: SketchDB | null = null;
  readonly available: boolean;
  /** The save each sketch was at when this window last read or wrote it. */
  private seen = new Map<string, number>();
  /** The document as this window last stored or read it, to tell what is not yet stored. */
  private stored: ProjectDocument | null = null;
  private readonly window = ulid();
  /** modifiedAt of the document left behind by saveOnLeave, until a normal save has it too. */
  private left: string | null = null;
  private channel: BroadcastChannel | null = null;
  /** Another window saved the sketch with this id. */
  onSavedElsewhere: ((id: string) => void) | null = null;

  constructor() {
    let ok = typeof indexedDB !== 'undefined';
    if (ok) {
      try {
        this.db = new SketchDB();
      } catch {
        ok = false;
      }
    }
    this.available = ok;
  }

  private get d(): SketchDB {
    if (!this.db) throw new Error('Storage is not available in this browser.');
    return this.db;
  }

  async open(): Promise<void> {
    await this.d.open();
    if (typeof BroadcastChannel !== 'undefined') {
      this.channel = new BroadcastChannel(CHANNEL);
      this.channel.onmessage = (e) => this.onSavedElsewhere?.(String(e.data));
    }
    await this.takeInLeftBehind();
  }

  /**
   * Save the working copy. Throws ChangedElsewhere, writing nothing, when another window has
   * saved or deleted the sketch since; `recreate` saves a deleted one again.
   */
  async save(doc: ProjectDocument, opts: { recreate?: boolean } = {}, now = Date.now()): Promise<void> {
    const d = this.d;
    const seen = this.seen.get(doc.id);
    let rev = 0;
    await d.transaction('rw', d.documents, d.snapshots, d.meta, async () => {
      const row = await d.documents.get(doc.id);
      if (!row && seen !== undefined && !opts.recreate) throw new ChangedElsewhere('deleted');
      // The same edit saved by another window (this one's own left-behind copy) is no conflict.
      const same = row?.modifiedAt === doc.modifiedAt && row.title === doc.title;
      if (row && (row.rev ?? 0) !== seen && !same) throw new ChangedElsewhere('changed');
      rev = (row?.rev ?? seen ?? 0) + 1;
      await d.documents.put({ id: doc.id, doc, title: doc.title, modifiedAt: doc.modifiedAt, rev });
      await d.meta.put({ key: 'currentDocId', value: doc.id });
      if (this.left === doc.modifiedAt) await d.meta.delete(LEAVING + this.window);
      const last = await d.snapshots.where('docId').equals(doc.id).reverse().sortBy('savedAt');
      if (!last[0] || now - last[0].savedAt >= SNAPSHOT_EVERY_MS) {
        await d.snapshots.add({ docId: doc.id, doc, savedAt: now });
        const all = await d.snapshots.where('docId').equals(doc.id).sortBy('savedAt');
        const old = all.slice(0, Math.max(0, all.length - SNAPSHOTS_KEPT)).map((r) => r.seq!);
        if (old.length) await d.snapshots.bulkDelete(old);
      }
    });
    this.seen.set(doc.id, rev);
    this.stored = doc;
    if (this.left === doc.modifiedAt) {
      this.left = null;
      this.forgetBrief(LEAVING_BRIEF + this.window);
    }
    this.channel?.postMessage(doc.id);
  }

  /**
   * The page may be going away: leave `doc` in one write, committed without waiting for anything
   * (a normal save takes several steps, and a closing page does not live to finish them).
   */
  saveOnLeave(doc: ProjectDocument): void {
    const seen = this.seen.get(doc.id) ?? null;
    const key = LEAVING_BRIEF + this.window;
    try {
      const saved = this.stored?.id === doc.id ? this.stored : undefined;
      localStorage.setItem(key, JSON.stringify({ doc: brief(doc, saved), seen } satisfies LeftBrief));
      this.left = doc.modifiedAt;
    } catch {
      // Too much for it, or not allowed: the write below may still get through.
      this.forgetBrief(key);
    }
    try {
      const tx = this.db!.backendDB().transaction('meta', 'readwrite');
      const value: LeftBehind = { doc, seen };
      tx.objectStore('meta').put({ key: LEAVING + this.window, value } satisfies MetaRow);
      tx.commit?.();
      this.left = doc.modifiedAt;
    } catch {
      // Not open, or refused: the normal save that runs beside this one reports it.
    }
  }

  /** What closed pages left in localStorage, by window. */
  private briefs(): Map<string, LeftBrief> {
    const out = new Map<string, LeftBrief>();
    try {
      for (const key of Object.keys(localStorage))
        if (key.startsWith(LEAVING_BRIEF))
          out.set(key.slice(LEAVING_BRIEF.length), JSON.parse(localStorage.getItem(key)!) as LeftBrief);
    } catch {
      // Not allowed here: nothing was left there either. (Each is written whole or not at all.)
    }
    return out;
  }

  private forgetBrief(key: string): void {
    try {
      localStorage.removeItem(key);
    } catch {
      // Not allowed here: nothing is there.
    }
  }

  /** Put what closed pages left unsaved in place; beside the stored sketch if that has moved on. */
  private async takeInLeftBehind(): Promise<void> {
    const d = this.d;
    const briefs = this.briefs();
    await d.transaction('rw', d.documents, d.trash, d.meta, async () => {
      const left = new Map<string, LeftBehind>();
      for (const m of await d.meta.where('key').startsWith(LEAVING).toArray()) {
        left.set(m.key.slice(LEAVING.length), m.value as LeftBehind);
        await d.meta.delete(m.key);
      }
      // Both were written at once, unless one did not get through: the later one counts.
      for (const [window, b] of briefs) {
        const other = left.get(window);
        if (other && other.doc.modifiedAt >= b.doc.modifiedAt) continue;
        const base = (await d.documents.get(b.doc.id)) ?? (await d.trash.get(b.doc.id));
        left.set(window, { doc: whole(b.doc, base?.doc), seen: b.seen });
      }
      for (const { doc, seen } of left.values()) {
        const row = await d.documents.get(doc.id);
        if (row && row.modifiedAt === doc.modifiedAt && row.title === doc.title) continue;
        const behind = !!row && (row.rev ?? 0) !== seen;
        const mine = behind ? { ...doc, id: ulid(), title: copyTitle(doc.title) } : doc;
        await d.documents.put({
          id: mine.id,
          doc: mine,
          title: mine.title,
          modifiedAt: mine.modifiedAt,
          rev: behind ? 1 : (row?.rev ?? 0) + 1,
        });
        await d.meta.put({ key: 'currentDocId', value: mine.id });
      }
    });
    for (const window of briefs.keys()) this.forgetBrief(LEAVING_BRIEF + window);
  }

  /**
   * The stored sketch when another window has saved it since this one last looked, else null.
   * Say `accept` once this window shows it: until then a save still counts as a conflict.
   */
  async newerCopy(id: string): Promise<{ doc: ProjectDocument; rev: number } | null> {
    const row = await this.d.documents.get(id);
    if (!row || (row.rev ?? 0) === this.seen.get(id)) return null;
    const r = loadDocument(row.doc);
    return r.ok ? { doc: r.document, rev: row.rev ?? 0 } : null;
  }

  accept(id: string, rev: number): void {
    this.seen.set(id, rev);
    this.stored = null; // until the next save, what is stored is the other window's copy
  }

  /** Load the current document, validating it; recover from snapshots if it is invalid. */
  async loadCurrent(): Promise<LoadResult | null> {
    const d = this.d;
    const meta = await d.meta.get('currentDocId');
    if (!meta) return null;
    return this.load(String(meta.value));
  }

  async load(id: string): Promise<LoadResult | null> {
    const d = this.d;
    const row = await d.documents.get(id);
    if (!row) return null;
    this.seen.set(id, row.rev ?? 0);
    // Older formats are migrated (the stored original stays until the next save), then validated.
    const r = loadDocument(row.doc);
    if (r.ok) {
      // Migrated or repaired, it is not what is stored until the next save.
      this.stored = r.document === row.doc ? row.doc : null;
      return { doc: r.document, ...(r.repaired ? { repaired: r.repaired } : {}) };
    }
    const reason = r.message;
    // Kept once, however often it is tried.
    const raw = JSON.stringify(row.doc);
    const kept = await d.quarantine.where('docId').equals(id).toArray();
    if (!kept.some((k) => JSON.stringify(k.raw) === raw))
      await d.quarantine.add({ docId: id, raw: row.doc, reason, at: new Date().toISOString() });
    const newer = r.reason === 'newer';
    const snaps = await d.snapshots.where('docId').equals(id).reverse().sortBy('savedAt');
    for (const s of snaps) {
      const v = loadDocument(s.doc);
      if (v.ok)
        return { doc: v.document, recovered: { reason, newer, from: 'snapshot', snapshotAt: s.savedAt } };
    }
    return { doc: createDocument(), recovered: { reason, newer, from: 'new' } };
  }

  /** Retitle a stored sketch in place (not the open one: that is an undoable edit). */
  async retitle(id: string, title: string): Promise<boolean> {
    const d = this.d;
    const done = await d.transaction('rw', d.documents, async () => {
      const row = await d.documents.get(id);
      if (!row) return false;
      await d.documents.put({ ...row, title, doc: { ...row.doc, title }, rev: (row.rev ?? 0) + 1 });
      return true;
    });
    if (done) this.channel?.postMessage(id);
    return done;
  }

  /** A stored sketch if it reads cleanly, else null; no recovery and no quarantine (previews). */
  async peek(id: string): Promise<ProjectDocument | null> {
    const row = await this.d.documents.get(id);
    if (!row) return null;
    const r = loadDocument(row.doc);
    return r.ok ? r.document : null;
  }

  async list(): Promise<DocSummary[]> {
    const rows = await this.d.documents.orderBy('modifiedAt').reverse().toArray();
    return rows.map((r) => ({ id: r.id, title: r.title, modifiedAt: r.modifiedAt }));
  }

  /** Move a sketch to Recently deleted (its snapshots go; the working copy is kept there). */
  async trash(id: string, now = Date.now()): Promise<void> {
    const d = this.d;
    await d.transaction('rw', d.documents, d.snapshots, d.trash, d.meta, async () => {
      const row = await d.documents.get(id);
      if (!row) return;
      await d.trash.put({ ...row, deletedAt: now });
      await d.documents.delete(id);
      await d.snapshots.where('docId').equals(id).delete();
      const cur = await d.meta.get('currentDocId');
      if (cur?.value === id) await d.meta.delete('currentDocId');
    });
  }

  /**
   * Bring a deleted sketch back to the sketch list; as a copy when a sketch with its id is there
   * again (another window kept working on it), which it must not replace.
   */
  async restore(id: string): Promise<void> {
    const d = this.d;
    await d.transaction('rw', d.documents, d.trash, async () => {
      const row = await d.trash.get(id);
      if (!row) return;
      const { deletedAt: _, ...kept } = row;
      if (await d.documents.get(id)) {
        const title = copyTitle(row.title, 'restored');
        const copy = { ...row.doc, id: ulid(), title };
        await d.documents.put({ ...kept, id: copy.id, title, doc: copy, rev: 1 });
      } else await d.documents.put({ ...kept, rev: (row.rev ?? 0) + 1 });
      await d.trash.delete(id);
    });
  }

  /** Remove a deleted sketch for good. */
  async purge(id: string): Promise<void> {
    await this.d.trash.delete(id);
  }

  /** Recently deleted, newest first; anything older than TRASH_DAYS is removed for good first. */
  async listTrash(now = Date.now()): Promise<TrashSummary[]> {
    const d = this.d;
    await d.trash
      .where('deletedAt')
      .below(now - TRASH_DAYS * 86_400_000)
      .delete();
    const rows = await d.trash.orderBy('deletedAt').reverse().toArray();
    return rows.map((r) => ({ id: r.id, title: r.title, modifiedAt: r.modifiedAt, deletedAt: r.deletedAt }));
  }

  async quarantined(): Promise<QuarantineRow[]> {
    return this.d.quarantine.toArray();
  }

  /** Let go of a kept copy (after it has been saved elsewhere, or is not wanted). */
  async discardQuarantined(seq: number): Promise<void> {
    await this.d.quarantine.delete(seq);
  }

  /**
   * Images are stored as their bytes, not as Blobs: WebKit refuses Blobs in IndexedDB in private
   * sessions (Safari Private Browsing, and test browsers), and bytes work everywhere.
   */
  async putBlob(id: string, blob: Blob): Promise<void> {
    await this.d.blobs.put({ id, data: await blob.arrayBuffer(), type: blob.type });
  }

  async getBlob(id: string): Promise<Blob | null> {
    const row = await this.d.blobs.get(id);
    if (!row) return null;
    return row.data ? new Blob([row.data], { type: row.type }) : (row.blob ?? null);
  }

  async getPrefs<T>(): Promise<Partial<T> | null> {
    const row = await this.d.meta.get('prefs');
    return (row?.value as Partial<T>) ?? null;
  }

  async setPrefs<T>(prefs: T): Promise<void> {
    await this.d.meta.put({ key: 'prefs', value: prefs });
  }
}

/** Ask the browser to keep our storage (not evicted under pressure). Best effort. */
export async function requestPersistence(): Promise<boolean> {
  try {
    return (await navigator.storage?.persist?.()) ?? false;
  } catch {
    return false;
  }
}
