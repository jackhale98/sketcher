/** Undo/redo over domain commands (ADR-008). One entry per committed user action. */

import { checkChange, type ChangeProblem, type ProjectDocument } from '@mechsketch/schema';
import { applyCommand, CommandError, type Command, type ViewHint } from './commands.ts';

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

/** Why an edit was refused, in plain words. */
function refusal(p: ChangeProblem): string {
  if (/^unknown |is not a reference point/.test(p.message))
    return 'It would leave something in the sketch pointing at an item that is not there.';
  if (p.message.startsWith('limits.min')) return 'The lower limit must be below the upper one.';
  switch (p.keyword) {
    case 'maxLength':
      return `The text is too long: it can have at most ${p.limit ?? 100} characters.`;
    case 'minLength':
      return 'The text cannot be empty.';
    case 'type':
      return 'One of the values is not a number.';
    case 'minimum':
    case 'maximum':
    case 'exclusiveMinimum':
    case 'exclusiveMaximum':
    case 'not':
      return 'One of the values is outside the range it can have.';
    default:
      return 'The sketch could not be opened again with this change.';
  }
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

  /**
   * Apply a new command; clears redo. Throws CommandError, changing nothing, when the command
   * cannot apply or when the result could not be opened again (a value that is not a number, a
   * name past its limit, a reference to nothing). Undo and redo are never refused.
   */
  execute(forward: Command, label: string, now?: Date): Change {
    const r = applyCommand(this.current, forward, now);
    const problem = checkChange(this.current, r.doc);
    if (problem) throw new CommandError(refusal(problem), `${problem.path} ${problem.message}`);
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

  /**
   * Give the document another id or title in place, keeping undo and redo: this sketch goes on as
   * a copy because the original was changed elsewhere. Not an undoable step.
   */
  adopt(patch: { id?: string; title?: string }): ProjectDocument {
    this.current = {
      ...this.current,
      ...(patch.id !== undefined ? { id: patch.id } : {}),
      ...(patch.title !== undefined ? { title: patch.title } : {}),
    };
    return this.current;
  }

  /** Replace the document without history (load, recovery, new document). */
  reset(doc: ProjectDocument): void {
    this.current = doc;
    this.undoStack = [];
    this.redoStack = [];
  }
}
