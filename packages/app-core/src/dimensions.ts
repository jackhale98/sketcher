/**
 * Dimensions of exact geometry (lines, circles, arcs) inside a part (owner request): change a
 * line's length or a circle's or arc's size after the part is made. One undo step.
 *
 * - A line keeps its start and direction; its end moves. The part's reference points at the old
 *   end (pins, sliders) move with it, so joints stay on the end. Parts pinned there stay where
 *   they are: the mechanism then reports it is not assembled until Assemble.
 * - A circle or arc keeps its centre. Gears and belts on that circle take the new radius.
 */
import type { Joint, Primitive, ProjectDocument } from '@mechsketch/schema';
import type { Command } from './commands.ts';

const SAME = 1e-9;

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
      const old = p.radius;
      const joints = doc.model.joints.flatMap((j): Joint[] => {
        if (j.kind !== 'gear' && j.kind !== 'belt') return [];
        const a = j.bodyA === body && Math.abs(j.radiusA - old) <= Math.max(SAME, 1e-6 * old);
        const c = j.bodyB === body && Math.abs(j.radiusB - old) <= Math.max(SAME, 1e-6 * old);
        if (!a && !c) return [];
        return [{ ...j, ...(a ? { radiusA: size.radius! } : {}), ...(c ? { radiusB: size.radius! } : {}) }];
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
