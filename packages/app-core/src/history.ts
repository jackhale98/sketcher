/** Undo/redo over domain commands (ADR-008). One entry per committed user action. */

import type { ProjectDocument } from '@mechsketch/schema';
import { applyCommand, type Command, type ViewHint } from './commands.ts';

export interface HistoryEntry {
  label: string;
  forward: Command;
  inverse: Command;
}

export interface Change {
  doc: ProjectDocument;
  viewHint?: ViewHint;
  label: string;
}

export class History {
  private undoStack: HistoryEntry[] = [];
  private redoStack: HistoryEntry[] = [];

  constructor(
    private current: ProjectDocument,
    private readonly limit = 500,
  ) {}

  get doc(): ProjectDocument {
    return this.current;
  }
  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }
  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }
  get undoLabel(): string | null {
    return this.undoStack.at(-1)?.label ?? null;
  }
  get redoLabel(): string | null {
    return this.redoStack.at(-1)?.label ?? null;
  }

  /** Apply a new command; clears redo. */
  execute(forward: Command, label: string, now?: Date): Change {
    const r = applyCommand(this.current, forward, now);
    this.current = r.doc;
    this.undoStack.push({ label, forward, inverse: r.inverse });
    if (this.undoStack.length > this.limit) this.undoStack.shift();
    this.redoStack = [];
    return { doc: r.doc, label, ...(r.viewHint ? { viewHint: r.viewHint } : {}) };
  }

  undo(now?: Date): Change | null {
    const e = this.undoStack.pop();
    if (!e) return null;
    const r = applyCommand(this.current, e.inverse, now);
    this.current = r.doc;
    this.redoStack.push({ label: e.label, forward: e.forward, inverse: e.inverse });
    return { doc: r.doc, label: e.label, ...(r.viewHint ? { viewHint: r.viewHint } : {}) };
  }

  redo(now?: Date): Change | null {
    const e = this.redoStack.pop();
    if (!e) return null;
    const r = applyCommand(this.current, e.forward, now);
    this.current = r.doc;
    this.undoStack.push({ label: e.label, forward: e.forward, inverse: r.inverse });
    return { doc: r.doc, label: e.label, ...(r.viewHint ? { viewHint: r.viewHint } : {}) };
  }

  /** Entries that can be undone. */
  get depth(): number {
    return this.undoStack.length;
  }

  /**
   * Fold the last `n` entries into one, so a single action that ran as several commands (make
   * parts, then join them) undoes in one step.
   */
  mergeLast(n: number, label: string): void {
    if (n < 2 || n > this.undoStack.length) return;
    const last = this.undoStack.splice(this.undoStack.length - n, n);
    this.undoStack.push({
      label,
      forward: { type: 'batch', commands: last.map((e) => e.forward) },
      inverse: { type: 'batch', commands: last.map((e) => e.inverse).reverse() },
    });
  }

  /** Replace the document without history (load, recovery, new document). */
  reset(doc: ProjectDocument): void {
    this.current = doc;
    this.undoStack = [];
    this.redoStack = [];
  }
}
