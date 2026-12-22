/**
 * SVG of the drawing (ADR-011). User units are millimetres of the world, y flipped so up is up.
 * When the scale is calibrated or declared, width and height are given in mm, so the file prints
 * and imports at true size; uncalibrated, they are in px at the nominal scale and the metadata says
 * the scale is not known. Metadata: title, scale status, units, app version, export time.
 */
import type { ProjectDocument } from '@mechsketch/schema';
import type { ExportInfo } from './export-csv.ts';
import { drawingShapes, type Shape } from './export-drawing.ts';
import type { Box } from './geometry.ts';
import { textWidth } from './helvetica.ts';

/** Ink and geometry colours of the exported drawing (print-friendly, theme-independent). */
export const EXPORT_COLORS = {
  ink: '#1f1d1a',
  geom: '#2f4b66',
  pin: '#1f1d1a',
  paper: '#ffffff',
  /** Moving parts at other steps: a light tint, not transparency (PDF 1.4 base has none). */
  ghost: '#c3ccd4',
  trace: '#c8553d',
} as const;

const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]!,
  );
const n = (v: number) => String(Number(v.toFixed(4)));

export interface SvgOptions {
  /** World box to show (the current view); the whole drawing when omitted. */
  box: Box;
  /** A margin around the box (m). */
  margin?: number;
  /** What to draw (default: the drawing alone); see `exportShapes` for traces and positions. */
  shapes?: Shape[];
}

function shapeSvg(s: Shape, line: number): string {
  const P = (x: number, y: number) => `${n(x * 1000)},${n(y * 1000)}`;
  const geom = s.ghost ? EXPORT_COLORS.ghost : (s.color ?? EXPORT_COLORS.geom);
  const cls = (s.ghost ? ' class="ghost"' : '') + (s.faded ? ' opacity="0.35"' : '');
  switch (s.kind) {
    case 'ink': {
      let d = '';
      for (let i = 0; i < s.xy.length; i += 2) d += `${i ? 'L' : 'M'}${P(s.xy[i]!, s.xy[i + 1]!)}`;
      return `<path${cls} d="${d}Z" fill="${esc(s.ghost ? EXPORT_COLORS.ghost : (s.color ?? EXPORT_COLORS.ink))}"/>`;
    }
    case 'line':
      return `<${s.closed ? 'polygon' : 'polyline'}${cls} points="${s.points.map((p) => P(p.x, p.y)).join(' ')}" fill="none" stroke="${geom}" stroke-width="${n(line)}" stroke-linecap="round" stroke-linejoin="round"/>`;
    case 'circle':
      return `<circle${cls} cx="${n(s.center.x * 1000)}" cy="${n(s.center.y * 1000)}" r="${n(s.r * 1000)}" fill="none" stroke="${geom}" stroke-width="${n(line)}"/>`;
    case 'arc': {
      const a1 = s.start + s.sweep;
      const x0 = s.center.x + s.r * Math.cos(s.start);
      const y0 = s.center.y + s.r * Math.sin(s.start);
      const x1 = s.center.x + s.r * Math.cos(a1);
      const y1 = s.center.y + s.r * Math.sin(a1);
      const r = n(s.r * 1000);
      if (Math.abs(s.sweep) >= 2 * Math.PI - 1e-9)
        return `<circle${cls} cx="${n(s.center.x * 1000)}" cy="${n(s.center.y * 1000)}" r="${r}" fill="none" stroke="${geom}" stroke-width="${n(line)}"/>`;
      // In the flipped frame CCW in the world is the SVG positive-angle direction: sweep flag 1.
      return `<path${cls} d="M${P(x0, y0)}A${r},${r} 0 ${Math.abs(s.sweep) > Math.PI ? 1 : 0} ${s.sweep > 0 ? 1 : 0} ${P(x1, y1)}" fill="none" stroke="${geom}" stroke-width="${n(line)}" stroke-linecap="round"/>`;
    }
    case 'dot':
      return `<circle cx="${n(s.at.x * 1000)}" cy="${n(s.at.y * 1000)}" r="${n(line * 1.5)}" fill="${geom}"/>`;
    case 'note':
      return ''; // drawn unflipped after the drawing (see drawingSvg)
    case 'trace':
      return `<polyline class="trace" points="${s.points.map((p) => P(p.x, p.y)).join(' ')}" fill="none" stroke="${EXPORT_COLORS.trace}" stroke-width="${n(line)}" stroke-linejoin="round"/>`;
    case 'pin':
      return `<circle${cls} cx="${n(s.at.x * 1000)}" cy="${n(s.at.y * 1000)}" r="${n(line * 4)}" fill="${EXPORT_COLORS.paper}" stroke="${EXPORT_COLORS.pin}" stroke-width="${n(line)}"${s.ground ? ' data-ground="true"' : ''}/>`;
  }
}

/**
 * The box grown to hold the text of the notes in it (`font`: its size in metres). A viewer without
 * Helvetica may set it a little wider, so there is some room to spare.
 */
function withNoteText(box: Box, shapes: readonly Shape[], font: number): Box {
  const b = { ...box };
  for (const s of shapes) {
    if (s.kind !== 'note') continue;
    const { x, y } = s.at;
    if (x < box.minX || x > box.maxX || y < box.minY || y > box.maxY) continue;
    b.maxX = Math.max(b.maxX, x + font * 0.7 + 1.1 * textWidth(s.text, font) + font / 2);
    b.minY = Math.min(b.minY, y - font * 0.7);
    b.maxY = Math.max(b.maxY, y + font * 0.7);
  }
  return b;
}

export function drawingSvg(doc: ProjectDocument, info: ExportInfo, opts: SvgOptions): string {
  const trueScale = doc.scale.status !== 'uncalibrated';
  const mpp = doc.scale.nominalMetresPerCssPx;
  const m = opts.margin ?? 0;
  const all = opts.shapes ?? drawingShapes(doc);
  // Notes are written at one size (mm), whatever the drawing's.
  const fontMm = trueScale ? 3 : 12 * mpp * 1000;
  const b = withNoteText(opts.box, all, fontMm / 1000);
  const minX = b.minX - m;
  const minY = b.minY - m;
  const w = Math.max(b.maxX - b.minX + 2 * m, 1e-6);
  const h = Math.max(b.maxY - b.minY + 2 * m, 1e-6);
  // Line weight: 0.35 mm on paper at true scale, else 1.5 px at the nominal scale (in world mm).
  const line = trueScale ? 0.35 : 1.5 * mpp * 1000;
  const size = trueScale
    ? `width="${n(w * 1000)}mm" height="${n(h * 1000)}mm"`
    : `width="${n(w / mpp)}" height="${n(h / mpp)}"`;
  const scale =
    doc.scale.status === 'calibrated'
      ? 'calibrated: true scale (1 user unit = 1 mm)'
      : doc.scale.status === 'declared'
        ? 'declared: true scale (1 user unit = 1 mm)'
        : 'uncalibrated: lengths are approximate; user units are nominal mm';
  const shapes = all.map((s) => shapeSvg(s, line)).filter(Boolean);
  // Notes: text stays upright, so it sits outside the flipped group (y negated by hand).
  const notes = all.flatMap((s) =>
    s.kind === 'note'
      ? [
          `<g class="note"><circle cx="${n(s.at.x * 1000)}" cy="${n(-s.at.y * 1000)}" r="${n(fontMm / 4)}" fill="${EXPORT_COLORS.ink}"/>` +
            `<text x="${n(s.at.x * 1000 + fontMm * 0.7)}" y="${n(-s.at.y * 1000 + fontMm * 0.35)}" font-family="Helvetica, Arial, sans-serif" font-size="${n(fontMm)}" fill="${EXPORT_COLORS.ink}">${esc(s.text)}</text></g>`,
        ]
      : [],
  );
  const meta = [
    ['title', doc.title],
    ['scale', scale],
    ['units', `user units mm; document shows ${doc.units.length}`],
    ['app', `Mechanical Sketchbook ${info.appVersion} (${info.commit})`],
    ['schemaVersion', String(doc.schemaVersion)],
    ...(doc.layers?.length
      ? [
          [
            'layers',
            doc.layers
              .filter((l) => l.visible)
              .map((l) => `${l.name}${l.inMechanism ? '' : ' (not in use)'}`)
              .join('; '),
          ],
        ]
      : []),
    ['exported', info.exportedAt],
  ]
    .map(([k, v]) => `<ms:${k}>${esc(v!)}</ms:${k}>`)
    .join('');
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:ms="https://jackhale98.github.io/sketcher/ns/export" ${size} viewBox="${n(minX * 1000)} ${n(-(minY + h) * 1000)} ${n(w * 1000)} ${n(h * 1000)}">`,
    `<title>${esc(doc.title)}</title>`,
    `<desc>${esc(`${doc.title}. Scale ${scale}.`)}</desc>`,
    `<metadata>${meta}</metadata>`,
    `<rect x="${n(minX * 1000)}" y="${n(-(minY + h) * 1000)}" width="${n(w * 1000)}" height="${n(h * 1000)}" fill="${EXPORT_COLORS.paper}"/>`,
    `<g transform="scale(1,-1)">`,
    ...shapes,
    `</g>`,
    ...notes,
    `</svg>`,
    '',
  ].join('\n');
}
