/**
 * Text notes on the sheet (M6). A note on a part keeps its place on the part (its point is in
 * the part's frame); a loose note stays where it was put.
 */
import type { Annotation, ProjectDocument } from '@mechsketch/schema';
import { bodyById, worldToLocal } from './bodies.ts';
import type { Command } from './commands.ts';
import { bodyPointToWorld, type Point } from './coords.ts';
import { ulid } from './ids.ts';

/** Note text size and box on screen (CSS px), shared by drawing and tapping. */
export const NOTE_FONT_PX = 12;
export const NOTE_CHAR_PX = 6.6;
export const NOTE_MAX_CHARS = 40;

export function noteWorld(doc: ProjectDocument, a: Annotation): Point {
  const b = a.ownerBodyId ? bodyById(doc, a.ownerBodyId) : undefined;
  return b ? bodyPointToWorld(b.pose, a.at.x, a.at.y) : a.at;
}

/** The note as shown: one line, long text cut with an ellipsis. */
export function noteLabel(a: Annotation): string {
  const t = a.text.replace(/\s+/g, ' ').trim();
  return t.length > NOTE_MAX_CHARS ? `${t.slice(0, NOTE_MAX_CHARS - 1)}…` : t;
}

/** Where a note's label sits on screen, from its point (CSS px; y down): up and to the right. */
export const NOTE_LABEL_OFFSET = { x: 7, y: -16 };

/** The note under world point p: its dot, or its label (mpp: metres per px). */
export function noteAt(doc: ProjectDocument, p: Point, mpp: number): string | null {
  const usable = new Set((doc.layers ?? []).filter((l) => l.visible && !l.locked).map((l) => l.id));
  const first = doc.layers?.[0]?.id;
  for (const a of [...(doc.annotations ?? [])].reverse()) {
    const l = a.layerId ?? first;
    if (l && !usable.has(l)) continue;
    const w = noteWorld(doc, a);
    const dx = (p.x - w.x) / mpp;
    const dy = (w.y - p.y) / mpp; // screen y runs down
    if (Math.hypot(dx, dy) < 10) return a.id;
    const width = 10 + noteLabel(a).length * NOTE_CHAR_PX;
    if (
      dx >= NOTE_LABEL_OFFSET.x - 2 &&
      dx <= NOTE_LABEL_OFFSET.x + width &&
      Math.abs(dy - NOTE_LABEL_OFFSET.y) <= 11
    )
      return a.id;
  }
  return null;
}

/** A new note at world point `at`, on part `bodyId` when given (it then moves with the part). */
export function addNoteCommand(
  doc: ProjectDocument,
  at: Point,
  text: string,
  bodyId: string | null,
): { command: Command; id: string } | null {
  const t = text.trim().slice(0, 500);
  if (!t) return null;
  const b = bodyId && bodyId !== doc.model.groundBodyId ? bodyById(doc, bodyId) : undefined;
  const id = ulid();
  const note: Annotation = b
    ? { id, text: t, at: worldToLocal(b.pose, at), ownerBodyId: b.id }
    : { id, text: t, at };
  return { command: { type: 'add', annotations: [note] }, id };
}
