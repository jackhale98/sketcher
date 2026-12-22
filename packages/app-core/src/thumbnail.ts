/**
 * A small picture of a sketch for the sketch library (design pass): the drawing's shapes fitted
 * into a w×h box, as SVG path data (y up in the world, down on the page). DOM-free.
 */
import type { ProjectDocument } from '@mechsketch/schema';
import type { Point } from './coords.ts';
import { drawingShapes, shapesBox, type Shape } from './export-drawing.ts';

export interface Thumbnail {
  /** Lines, circles, arcs and ropes: to be stroked. */
  lines: string;
  /** Freehand ink outlines: to be filled. */
  ink: string;
}

const f = (v: number) => (Math.round(v * 10) / 10).toString();

export function sketchThumbnail(doc: ProjectDocument, w = 160, h = 104, pad = 10): Thumbnail | null {
  const shapes = drawingShapes(doc).filter((s: Shape) => !s.faded && s.kind !== 'note');
  if (!shapes.length) return null;
  const box = shapesBox(shapes);
  const bw = box.maxX - box.minX;
  const bh = box.maxY - box.minY;
  if (!Number.isFinite(bw) || !Number.isFinite(bh)) return null;
  const k = Math.min((w - 2 * pad) / Math.max(bw, 1e-9), (h - 2 * pad) / Math.max(bh, 1e-9));
  const ox = (w - bw * k) / 2 - box.minX * k;
  const oy = (h - bh * k) / 2 + box.maxY * k;
  const X = (x: number) => f(ox + x * k);
  const Y = (y: number) => f(oy - y * k);
  const lines: string[] = [];
  const ink: string[] = [];
  const circle = (c: Point, radius: number) => {
    const r = f(radius * k);
    lines.push(
      `M${X(c.x - radius)} ${Y(c.y)}a${r} ${r} 0 1 0 ${f(2 * radius * k)} 0a${r} ${r} 0 1 0 ${f(-2 * radius * k)} 0`,
    );
  };
  for (const s of shapes) {
    switch (s.kind) {
      case 'line':
        if (s.points.length < 2) break;
        lines.push(`M${s.points.map((p) => `${X(p.x)} ${Y(p.y)}`).join('L')}${s.closed ? 'Z' : ''}`);
        break;
      case 'circle':
        circle(s.center, s.r);
        break;
      case 'arc': {
        const a0 = s.start;
        const a1 = s.start + s.sweep;
        const r = f(s.r * k);
        const large = Math.abs(s.sweep) > Math.PI ? 1 : 0;
        // World CCW is clockwise on the flipped page: sweep flag 0.
        const sweep = s.sweep > 0 ? 0 : 1;
        const from = `${X(s.center.x + s.r * Math.cos(a0))} ${Y(s.center.y + s.r * Math.sin(a0))}`;
        const to = `${X(s.center.x + s.r * Math.cos(a1))} ${Y(s.center.y + s.r * Math.sin(a1))}`;
        // An arc that ends where it starts is not drawn at all: a (nearly) full turn is a circle.
        if (large && from === to) circle(s.center, s.r);
        else lines.push(`M${from}A${r} ${r} 0 ${large} ${sweep} ${to}`);
        break;
      }
      case 'pin': {
        const r = 2.5;
        lines.push(
          `M${f(ox + s.at.x * k - r)} ${Y(s.at.y)}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`,
        );
        break;
      }
      case 'ink': {
        const pts: string[] = [];
        for (let i = 0; i + 1 < s.xy.length; i += 2) pts.push(`${X(s.xy[i]!)} ${Y(s.xy[i + 1]!)}`);
        if (pts.length >= 3) ink.push(`M${pts.join('L')}Z`);
        break;
      }
      default:
        break;
    }
  }
  return { lines: lines.join(''), ink: ink.join('') };
}
