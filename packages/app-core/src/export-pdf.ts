/**
 * PDF snapshot (ADR-011, plan §11.3): title, the drawing with a scale bar, units and scale status,
 * and the measurement table with targets and pass/fail. A4 landscape, PDF 1.4, written here with
 * no library: base-14 Helvetica (WinAnsi), paths only, an Info dictionary with the export metadata.
 *
 * Drawing scale: at true scale (calibrated or declared) 1:1 when it fits, else the largest standard
 * reduction that fits (1:2, 1:5, …); a drawing that would fill under a quarter of the page is
 * enlarged (2:1, 5:1, 10:1), stated on the page; uncalibrated, fitted and
 * marked "not to scale".
 */
import type { Measurement, ProjectDocument } from '@mechsketch/schema';
import type { ExportInfo } from './export-csv.ts';
import { arcBeziers, drawingShapes, type Shape } from './export-drawing.ts';
import { PARKED_ALPHA } from './layers.ts';
import { EXPORT_COLORS } from './export-svg.ts';
import type { Box } from './geometry.ts';
import { evaluateMeasurement, type Evaluated } from './measure.ts';
import { formatAngle, formatLength, metresToUnit } from './units.ts';

const PT_PER_M = 72 / 0.0254;
const PAGE = { w: 841.89, h: 595.28 };
const MARGIN = 36;

/** WinAnsi text for a PDF string: printable ASCII as is, a few symbols mapped, the rest '?'. */
export function pdfText(s: string): string {
  const map: Record<string, string> = {
    '°': '\\260',
    '²': '\\262',
    µ: '\\265',
    '±': '\\261',
    '×': '\\327',
    '–': '\\226',
    '—': '\\227',
    '−': '-',
    '≥': '>=',
    '≤': '<=',
    '≈': '~',
    '…': '\\205',
    '·': '\\267',
  };
  let out = '';
  for (const c of s) {
    if (c === '(' || c === ')' || c === '\\') out += `\\${c}`;
    else if (c >= ' ' && c <= '~') out += c;
    else if (map[c]) out += map[c];
    else if (/\s/.test(c)) out += ' ';
    else out += '?';
  }
  return out;
}

/** Helvetica advance widths (1/1000 em) for ASCII 32–126, for right alignment and truncation. */
const HELV = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556,
  556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278,
  500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469,
  556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500,
  278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];
export function textWidth(s: string, size: number): number {
  let w = 0;
  for (const c of s) {
    const k = c.charCodeAt(0);
    w += k >= 32 && k <= 126 ? HELV[k - 32]! : 556;
  }
  return (w * size) / 1000;
}
function fit(s: string, size: number, max: number): string {
  if (textWidth(s, size) <= max) return s;
  let t = s;
  while (t.length > 1 && textWidth(`${t}...`, size) > max) t = t.slice(0, -1);
  return `${t}...`;
}

const n = (v: number) => String(Number(v.toFixed(2)));
/** A colour lightened towards white (PDF 1.4 base has no transparency): a parked layer. */
const faded = (hex: string, on: boolean | undefined) => {
  if (!on) return hex;
  const v = /^#?([0-9a-f]{6})$/i.exec(hex)?.[1];
  if (!v) return hex;
  return `#${[0, 2, 4]
    .map((i) =>
      Math.round(255 - (255 - parseInt(v.slice(i, i + 2), 16)) * PARKED_ALPHA)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
};
const rgb = (hex: string) => {
  const v = /^#?([0-9a-f]{6})$/i.exec(hex)?.[1];
  if (!v) return '0 0 0';
  return [0, 2, 4].map((i) => n(parseInt(v.slice(i, i + 2), 16) / 255)).join(' ');
};

/** Value of a measurement as shown in the app (the '~' marks an uncalibrated length). */
export function measurementValueText(doc: ProjectDocument, m: Measurement, e: Evaluated): string {
  const approximate = doc.scale.status === 'uncalibrated';
  const L = (v: number) => formatLength(v, doc.units, { approximate });
  if (e.broken) return 'broken reference';
  const v = e.value;
  if (!v) return e.reason ?? 'no value';
  switch (v.kind) {
    case 'distance':
      return L(v.value);
    case 'delta':
      return `dx ${L(v.dx)}, dy ${L(v.dy)}`;
    case 'position':
      return `x ${L(v.x)}, y ${L(v.y)}`;
    case 'angle':
      return formatAngle(v.value, doc.units);
    case 'clearance':
      return v.result.overlap ? 'overlap' : L(v.value);
  }
}

export function targetText(doc: ProjectDocument, m: Measurement): string {
  const t = m.target;
  if (!t) return '';
  const f = (v: number) => (m.kind === 'angle' ? formatAngle(v, doc.units) : formatLength(v, doc.units));
  const tol = t.tolerance ? ` ± ${f(t.tolerance)}` : '';
  return `${t.op === '==' ? '=' : t.op} ${f(t.value)}${tol}`;
}

/** A round scale-bar length (m) near a quarter of `span` (m): 1, 2 or 5 × 10^k in the display unit. */
function barLength(span: number, unit: ProjectDocument['units']['length']): number {
  const per = metresToUnit(1, unit); // display units per metre
  const want = (span / 4) * per;
  const p = 10 ** Math.floor(Math.log10(want));
  const step =
    [1, 2, 5, 10]
      .map((k) => k * p)
      .filter((v) => v <= want)
      .pop() ?? p;
  return step / per;
}

const RATIOS = [10, 5, 2, 1, 1 / 2, 1 / 5, 1 / 10, 1 / 20, 1 / 50, 1 / 100, 1 / 200, 1 / 500, 1 / 1000];

/** The PDF file as bytes (every character written is Latin-1, one byte each). */
export function snapshotPdf(
  doc: ProjectDocument,
  info: ExportInfo,
  opts: { box: Box; subtitle?: string; shapes?: Shape[] },
): Uint8Array {
  const trueScale = doc.scale.status !== 'uncalibrated';
  const b = opts.box;
  const bw = Math.max(b.maxX - b.minX, 1e-6);
  const bh = Math.max(b.maxY - b.minY, 1e-6);
  const ms = doc.measurements.filter((m) => !m.hidden);
  const rowH = 15;
  const tableH = ms.length ? Math.min(ms.length + 1, 12) * rowH + 8 : 0;
  // Drawing area under the title block and above the scale bar and the table.
  const area = { x: MARGIN, y: MARGIN + tableH + 34, w: PAGE.w - 2 * MARGIN, h: 0 };
  area.h = PAGE.h - MARGIN - 52 - area.y;
  const fitK = Math.min(area.w / (bw * PT_PER_M), area.h / (bh * PT_PER_M));
  // Full size when it fits; enlarged only when a drawing would fill under a quarter of the page.
  const ratio = trueScale ? (RATIOS.find((r) => r <= fitK && (r <= 1 || fitK >= 4)) ?? fitK) : fitK;
  const k = ratio * PT_PER_M; // points per world metre
  const ox = area.x + (area.w - bw * k) / 2 - b.minX * k;
  const oy = area.y + (area.h - bh * k) / 2 - b.minY * k;
  const X = (x: number) => n(ox + x * k);
  const Y = (y: number) => n(oy + y * k);

  const c: string[] = [];
  const text = (x: number, y: number, size: number, s: string, bold = false) =>
    c.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${n(x)} ${n(y)} Td (${pdfText(s)}) Tj ET`);

  // Drawing, clipped to its area.
  c.push('q', `${n(area.x)} ${n(area.y)} ${n(area.w)} ${n(area.h)} re W n`, '1 J 1 j');
  const lw = 0.8;
  for (const s of opts.shapes ?? drawingShapes(doc)) {
    const geom = rgb(faded(s.ghost ? EXPORT_COLORS.ghost : (s.color ?? EXPORT_COLORS.geom), s.faded));
    switch (s.kind) {
      case 'note': {
        const x = ox + s.at.x * k;
        const y = oy + s.at.y * k;
        const bz = arcBeziers({ x: 0, y: 0 }, 1.5, 0, 2 * Math.PI);
        const P = (p: { x: number; y: number }) => `${n(x + p.x)} ${n(y + p.y)}`;
        c.push(
          `${rgb(EXPORT_COLORS.ink)} rg`,
          `${P(bz[0]![0]!)} m`,
          ...bz.map((q) => `${P(q[1]!)} ${P(q[2]!)} ${P(q[3]!)} c`),
          'f',
        );
        c.push(`BT /F1 8 Tf ${n(x + 4)} ${n(y - 2.8)} Td (${pdfText(s.text)}) Tj ET`);
        break;
      }
      case 'trace':
        c.push(`${rgb(EXPORT_COLORS.trace)} RG ${lw} w`);
        c.push(...s.points.map((p, i) => `${X(p.x)} ${Y(p.y)} ${i ? 'l' : 'm'}`), 'S');
        break;
      case 'ink': {
        const pts: string[] = [];
        for (let i = 0; i < s.xy.length; i += 2)
          pts.push(`${X(s.xy[i]!)} ${Y(s.xy[i + 1]!)} ${i ? 'l' : 'm'}`);
        c.push(`${s.ghost ? geom : rgb(faded(s.color ?? EXPORT_COLORS.ink, s.faded))} rg`, ...pts, 'h f');
        break;
      }
      case 'line':
        c.push(`${geom} RG ${lw} w`);
        c.push(...s.points.map((p, i) => `${X(p.x)} ${Y(p.y)} ${i ? 'l' : 'm'}`), s.closed ? 's' : 'S');
        break;
      case 'circle':
      case 'arc': {
        const sweep = s.kind === 'circle' ? 2 * Math.PI : s.sweep;
        const start = s.kind === 'circle' ? 0 : s.start;
        const bz = arcBeziers(s.center, s.r, start, sweep);
        c.push(`${geom} RG ${lw} w`, `${X(bz[0]![0]!.x)} ${Y(bz[0]![0]!.y)} m`);
        for (const q of bz)
          c.push(`${X(q[1]!.x)} ${Y(q[1]!.y)} ${X(q[2]!.x)} ${Y(q[2]!.y)} ${X(q[3]!.x)} ${Y(q[3]!.y)} c`);
        c.push(s.kind === 'circle' ? 's' : 'S');
        break;
      }
      case 'dot':
      case 'pin': {
        const r = s.kind === 'pin' ? 3 : 1.2;
        const bz = arcBeziers({ x: 0, y: 0 }, r, 0, 2 * Math.PI);
        const cx = ox + s.at.x * k;
        const cy = oy + s.at.y * k;
        const P = (p: { x: number; y: number }) => `${n(cx + p.x)} ${n(cy + p.y)}`;
        c.push(
          s.kind === 'pin'
            ? `${rgb(EXPORT_COLORS.paper)} rg ${rgb(faded(EXPORT_COLORS.pin, s.faded))} RG ${lw} w`
            : `${geom} rg`,
          `${P(bz[0]![0]!)} m`,
          ...bz.map((q) => `${P(q[1]!)} ${P(q[2]!)} ${P(q[3]!)} c`),
          s.kind === 'pin' ? 'b' : 'f',
        );
        break;
      }
    }
  }
  c.push('Q');

  // Title block.
  c.push('0 g');
  const top = PAGE.h - MARGIN;
  text(MARGIN, top - 16, 16, fit(doc.title, 16, PAGE.w - 2 * MARGIN), true);
  const scaleText = trueScale
    ? `Scale ${ratio >= 1 ? `${n(ratio)}:1` : `1:${n(1 / ratio)}`} (${doc.scale.status}) on A4`
    : 'Not to scale: the scale is not set, lengths are approximate (~)';
  text(
    MARGIN,
    top - 32,
    9,
    fit(
      [
        opts.subtitle,
        `Lengths in ${doc.units.length}, angles in ${doc.units.angle === 'deg' ? 'degrees' : 'radians'}`,
        scaleText,
      ]
        .filter(Boolean)
        .join(' · '),
      9,
      PAGE.w - 2 * MARGIN,
    ),
  );
  text(
    PAGE.w - MARGIN - textWidth(info.exportedAt.slice(0, 10), 9),
    top - 16,
    9,
    info.exportedAt.slice(0, 10),
  );
  c.push(`0.6 G 0.5 w ${n(MARGIN)} ${n(top - 40)} m ${n(PAGE.w - MARGIN)} ${n(top - 40)} l S`);
  // Layer legend (more than one layer shown): swatch and name, right-aligned under the date.
  const shown = (doc.layers ?? []).filter((l) => l.visible);
  if (shown.length > 1) {
    let x = PAGE.w - MARGIN;
    for (const l of [...shown].reverse()) {
      const name = `${l.name}${l.inMechanism ? '' : ' (not in use)'}`;
      x -= textWidth(name, 8);
      text(x, top - 32, 8, name);
      x -= 11;
      c.push(
        `${rgb(faded(l.color ?? EXPORT_COLORS.geom, !l.inMechanism))} rg ${n(x)} ${n(top - 33)} 8 8 re f 0 g`,
      );
      x -= 12;
    }
  }

  // Scale bar under the drawing.
  const bl = barLength(bw, doc.units.length);
  const by = area.y - 18;
  const bx = MARGIN;
  const len = bl * k;
  c.push(
    '0 g 0 G 0.8 w',
    `${n(bx)} ${n(by)} ${n(len / 2)} 4 re f`,
    `${n(bx + len / 2)} ${n(by)} ${n(len / 2)} 4 re S`,
  );
  text(
    bx + len + 6,
    by,
    8,
    `${trueScale ? '' : '~'}${n(metresToUnit(bl, doc.units.length))} ${doc.units.length}`,
  );

  // Measurement table: name, value, target, result.
  if (ms.length) {
    const cols = [MARGIN, MARGIN + 220, MARGIN + 460, MARGIN + 640];
    let y = area.y - 40;
    const head = ['Measurement', 'Value', 'Target', 'Result'];
    head.forEach((h, i) => text(cols[i]!, y, 8, h, true));
    c.push(`0.6 G 0.5 w ${n(MARGIN)} ${n(y - 4)} m ${n(PAGE.w - MARGIN)} ${n(y - 4)} l S 0 g`);
    const shown = ms.slice(0, 11);
    for (const m of shown) {
      y -= rowH;
      const e = evaluateMeasurement(doc, m);
      const res = e.status === 'pass' ? 'pass' : e.status === 'fail' ? 'FAIL' : '';
      text(cols[0]!, y, 9, fit(m.name, 9, 210));
      text(cols[1]!, y, 9, fit(measurementValueText(doc, m, e), 9, 230));
      text(cols[2]!, y, 9, fit(targetText(doc, m), 9, 170));
      if (res) {
        if (res === 'FAIL') c.push('0.75 0.2 0.15 rg');
        text(cols[3]!, y, 9, res, res === 'FAIL');
        c.push('0 g');
      }
    }
    if (ms.length > shown.length)
      text(cols[0]!, y - rowH, 8, `and ${ms.length - shown.length} more (see the CSV export)`);
  }
  const stream = c.join('\n');

  const date = (iso: string) => {
    const d = iso.replace(/[-:T]/g, '').slice(0, 14);
    return `D:${d}Z`;
  };
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${n(PAGE.w)} ${n(PAGE.h)}] /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> /Contents 4 0 R >>`,
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
    `<< /Title (${pdfText(doc.title)}) /Producer (${pdfText(`Mechanical Sketchbook ${info.appVersion} (${info.commit})`)}) /CreationDate (${date(info.exportedAt)}) /ScaleStatus (${doc.scale.status}) /Units (${doc.units.length}) /SchemaVersion (${doc.schemaVersion}) >>`,
  ];
  let pdf = '%PDF-1.4\n%âãÏÓ\n';
  const offsets: number[] = [];
  const bytes = (s: string) => s.length;
  objects.forEach((o, i) => {
    offsets.push(bytes(pdf));
    pdf += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = bytes(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) pdf += `${String(o).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info ${objects.length} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Uint8Array.from(pdf, (ch) => ch.charCodeAt(0) & 0xff);
}
