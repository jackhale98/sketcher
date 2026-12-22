/**
 * Dimensions of exact geometry (lines, circles, arcs) inside a part (owner request): change a
 * line's length or a circle's or arc's size after the part is made. One undo step.
 *
 * - A line keeps its start and direction; its end moves. The part's reference points at the old
 *   end (pins, sliders) move with it, so joints stay on the end. Parts pinned there stay where
 *   they are: the mechanism then reports it is not assembled until Assemble.
 * - A circle or arc keeps its centre. Gears, belts and rack pinions running on that circle change
 *   with it, by the same factor: a gear's pitch radius is the drawn radius fitted to its partner
 *   when they were meshed, so the two are close but seldom equal.
 */
import type { CirclePrimitive, Joint, Primitive, ProjectDocument } from '@mechsketch/schema';
import type { Command } from './commands.ts';
import { GEAR_SNAP } from './joints.ts';

const SAME = 1e-9;

/**
 * Does a wheel of pitch radius `r` on part `body` run on circle `p`? It is the part's circle
 * nearest that radius (stacked gears have several), within what meshing may have changed it by.
 */
function runsOn(doc: ProjectDocument, body: string, r: number, p: CirclePrimitive): boolean {
  if (Math.max(r / p.radius, p.radius / r) > 1 / (1 - GEAR_SNAP) + SAME) return false;
  const off = Math.abs(p.radius - r);
  return doc.sketch.primitives.every(
    (q) => q.kind !== 'circle' || q.ownerBodyId !== body || Math.abs(q.radius - r) >= off,
  );
}

export function resizeCommand(
  doc: ProjectDocument,
  primitiveId: string,
  size: { length?: number; radius?: number },
): Command | null {
  const p = doc.sketch.primitives.find((x) => x.id === primitiveId);
  if (!p) return null;
  const commands: Command[] = [];
  if (p.kind === 'segment' && size.length && size.length > 0) {
    const dx = p.end.x - p.start.x;
    const dy = p.end.y - p.start.y;
    const L = Math.hypot(dx, dy);
    const ux = L > 0 ? dx / L : 1;
    const uy = L > 0 ? dy / L : 0;
    const end = { x: p.start.x + ux * size.length, y: p.start.y + uy * size.length };
    const next: Primitive = { ...p, end, typedLength: size.length };
    commands.push({ type: 'replacePrimitive', value: next });
    const b = p.ownerBodyId ? doc.model.bodies.find((x) => x.id === p.ownerBodyId) : undefined;
    if (b) {
      const tol = Math.max(SAME, 1e-6 * L);
      const moved = b.referencePoints.map((r) =>
        Math.hypot(r.x - p.end.x, r.y - p.end.y) <= tol ? { ...r, x: end.x, y: end.y } : r,
      );
      if (moved.some((r, i) => r !== b.referencePoints[i]))
        commands.push({ type: 'replace', items: { bodies: [{ ...b, referencePoints: moved }] } });
    }
  } else if ((p.kind === 'circle' || p.kind === 'arc') && size.radius && size.radius > 0) {
    commands.push({ type: 'replacePrimitive', value: { ...p, radius: size.radius } });
    if (p.kind === 'circle' && p.ownerBodyId) {
      const body = p.ownerBodyId;
      // A radius equal to the drawn one becomes the new one exactly.
      const next = (r: number) =>
        Math.abs(r - p.radius) <= Math.max(SAME, 1e-6 * p.radius)
          ? size.radius!
          : (r * size.radius!) / p.radius;
      const joints = doc.model.joints.flatMap((j): Joint[] => {
        if (j.kind === 'rackPinion')
          return j.bodyA === body && runsOn(doc, body, j.radius, p) ? [{ ...j, radius: next(j.radius) }] : [];
        if (j.kind !== 'gear' && j.kind !== 'belt') return [];
        const a = j.bodyA === body && runsOn(doc, body, j.radiusA, p);
        const c = j.bodyB === body && runsOn(doc, body, j.radiusB, p);
        if (!a && !c) return [];
        return [
          { ...j, ...(a ? { radiusA: next(j.radiusA) } : {}), ...(c ? { radiusB: next(j.radiusB) } : {}) },
        ];
      });
      // A rope around the circle runs on the new radius (its length stays: the mechanism
      // reassembles, or says it cannot).
      for (const j of doc.model.joints)
        if (j.kind === 'rope' && j.stops.some((st) => st.primitiveId === p.id))
          joints.push({
            ...j,
            stops: j.stops.map((st) =>
              st.primitiveId === p.id ? { ...st, radius: size.radius! } : st,
            ) as typeof j.stops,
          });
      if (joints.length) commands.push({ type: 'replace', items: { joints } });
    }
  } else return null;
  return commands.length === 1 ? commands[0]! : { type: 'batch', commands };
}
