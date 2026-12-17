/**
 * IndexedDB persistence (ADR-009) via Dexie.
 * - documents: the working copy of each sketch.
 * - snapshots: a ring of recent copies per document (at most one per 2 minutes, last 5 kept),
 *   used when the working copy fails validation.
 * - quarantine: raw documents that failed to load, kept intact for export (plan §12).
 * - meta: current document id and app preferences.
 * - blobs: underlay image files, referenced by underlay `source.blobId`.
 * - trash: deleted sketches, kept for TRASH_DAYS so a delete can be undone (Recently deleted).
 */

import Dexie, { type Table } from 'dexie';
import { createDocument } from '@mechsketch/app-core';
import { loadDocument, type ProjectDocument } from '@mechsketch/schema';

interface DocRow {
  id: string;
  doc: ProjectDocument;
  title: string;
  modifiedAt: string;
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

export interface LoadResult {
  doc: ProjectDocument;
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
  }

  async save(doc: ProjectDocument, now = Date.now()): Promise<void> {
    const d = this.d;
    await d.transaction('rw', d.documents, d.snapshots, d.meta, async () => {
      await d.documents.put({ id: doc.id, doc, title: doc.title, modifiedAt: doc.modifiedAt });
      await d.meta.put({ key: 'currentDocId', value: doc.id });
      const last = await d.snapshots.where('docId').equals(doc.id).reverse().sortBy('savedAt');
      if (!last[0] || now - last[0].savedAt >= SNAPSHOT_EVERY_MS) {
        await d.snapshots.add({ docId: doc.id, doc, savedAt: now });
        const all = await d.snapshots.where('docId').equals(doc.id).sortBy('savedAt');
        const old = all.slice(0, Math.max(0, all.length - SNAPSHOTS_KEPT)).map((r) => r.seq!);
        if (old.length) await d.snapshots.bulkDelete(old);
      }
    });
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
    // Older formats are migrated (the stored original stays until the next save), then validated.
    const r = loadDocument(row.doc);
    if (r.ok) return { doc: r.document };
    const reason = r.message;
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
    return d.transaction('rw', d.documents, async () => {
      const row = await d.documents.get(id);
      if (!row) return false;
      await d.documents.put({ ...row, title, doc: { ...row.doc, title } });
      return true;
    });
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

  /** Bring a deleted sketch back to the sketch list. */
  async restore(id: string): Promise<void> {
    const d = this.d;
    await d.transaction('rw', d.documents, d.trash, async () => {
      const row = await d.trash.get(id);
      if (!row) return;
      const { deletedAt: _, ...doc } = row;
      await d.documents.put(doc);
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
