import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import type { Measurement } from '@mechsketch/schema';
import { applyCommand } from '../src/commands.ts';
import { drawingBox, drawingShapes } from '../src/export-drawing.ts';
import { pdfText, snapshotPdf, textWidth } from '../src/export-pdf.ts';
import { drawingSvg } from '../src/export-svg.ts';
import { ulid } from '../src/ids.ts';
import { docWith, seg, stroke } from './helpers.ts';

const INFO = { appVersion: '0.5.0', commit: 'abc1234', exportedAt: '2026-12-15T10:00:00.000Z' };

function drawing(status: 'uncalibrated' | 'calibrated' = 'calibrated') {
  const s = seg(0, 0, 0.1, 0);
  const arc = {
    kind: 'arc' as const,
    id: ulid(),
    center: { x: 0.05, y: 0 },
    radius: 0.02,
    startAngle: 0,
    sweepAngle: Math.PI / 2,
  };
  const ink = stroke([
    [0, 0.03],
    [0.04, 0.05],
    [0.08, 0.03],
  ]);
  let d = docWith([ink], [s, arc]);
  d = { ...d, title: 'Test <drawing> & (more)', scale: { ...d.scale, status } };
  const m: Measurement = {
    kind: 'distance',
    id: ulid(),
    name: 'Bar length',
    from: { kind: 'primitivePoint', primitiveId: s.id, role: 'start' },
    to: { kind: 'primitivePoint', primitiveId: s.id, role: 'end' },
    target: { op: '>=', value: 0.12 },
  };
  d = applyCommand(d, { type: 'add', measurements: [m] }).doc;
  return d;
}

/** Parse with Python's XML parser (an external, strict reader) and pull out what we check. */
function readSvg(svg: string): { width: string; viewBox: string; title: string; paths: number; arc: string } {
  return JSON.parse(
    execFileSync(
      'python3',
      [
        '-c',
        `import sys,json,xml.etree.ElementTree as E
r=E.fromstring(sys.stdin.read()); ns='{http://www.w3.org/2000/svg}'
ps=r.findall('.//'+ns+'path')
print(json.dumps({'width':r.get('width'),'viewBox':r.get('viewBox'),'title':r.find(ns+'title').text,'paths':len(ps),'arc':[p.get('d') for p in ps if 'A' in p.get('d')][0]}))`,
      ],
      { input: svg },
    ).toString(),
  );
}

describe('drawing export: SVG', () => {
  it('true scale when calibrated: mm user units, size in mm, metadata, well-formed XML', () => {
    const d = drawing();
    const box = drawingBox(d);
    const svg = drawingSvg(d, INFO, { box, margin: 0.005 });
    const r = readSvg(svg);
    const w = (box.maxX - box.minX + 0.01) * 1000;
    expect(parseFloat(r.width)).toBeCloseTo(w, 3);
    expect(r.width.endsWith('mm')).toBe(true);
    expect(r.viewBox.split(' ').map(Number)[2]).toBeCloseTo(w, 3);
    expect(r.title).toBe('Test <drawing> & (more)');
    expect(svg).toContain('<ms:scale>calibrated: true scale');
    expect(svg).toContain('<ms:app>Mechanical Sketchbook 0.5.0 (abc1234)</ms:app>');
    // Ink outline and the arc: 50,0 + 20 → (70,0) to (50,20), a CCW quarter (sweep flag 1).
    expect(r.paths).toBe(2);
    expect(r.arc).toBe('M70,0A20,20 0 0 1 50,20');
  });

  it('uncalibrated: px size, and the metadata says lengths are approximate', () => {
    const d = drawing('uncalibrated');
    const svg = drawingSvg(d, INFO, { box: drawingBox(d) });
    const r = readSvg(svg);
    expect(r.width.endsWith('mm')).toBe(false);
    expect(svg).toContain('approximate');
  });

  it('shapes follow parts and include pins', () => {
    const d = drawing();
    expect(drawingShapes(d).map((s) => s.kind)).toEqual(['ink', 'line', 'arc']);
  });
});

describe('drawing export: PDF snapshot', () => {
  it('a valid PDF: header, xref offsets point at their objects, title and table text', () => {
    const d = drawing();
    const bytes = snapshotPdf(d, INFO, { box: drawingBox(d) });
    const s = String.fromCharCode(...bytes);
    expect(s.startsWith('%PDF-1.4')).toBe(true);
    const xref = Number(/startxref\n(\d+)/.exec(s)![1]);
    expect(s.slice(xref, xref + 4)).toBe('xref');
    const offs = [...s.slice(xref).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
    offs.forEach((o, i) => expect(s.slice(o, o + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`));
    const len = Number(/\/Length (\d+) >>\nstream\n/.exec(s)![1]);
    const start = s.indexOf('stream\n') + 7;
    expect(s.slice(start + len, start + len + 10)).toBe('\nendstream');
    expect(s).toContain('(Test <drawing> & \\(more\\)) Tj');
    expect(s).toContain('(Bar length) Tj');
    expect(s).toContain('(>= 120.0 mm) Tj');
    expect(s).toContain('(FAIL) Tj');
    expect(s).toContain('Scale 1:1 \\(calibrated\\) on A4');
  });

  it('uncalibrated drawings are marked not to scale', () => {
    const d = drawing('uncalibrated');
    const s = String.fromCharCode(...snapshotPdf(d, INFO, { box: drawingBox(d) }));
    expect(s).toContain('Not to scale');
  });

  it('text: WinAnsi symbols, escapes, Helvetica widths', () => {
    expect(pdfText('12.5° (a) \\ x²')).toBe('12.5\\260 \\(a\\) \\\\ x\\262');
    expect(pdfText('≥ 3 −1 漢')).toBe('>= 3 -1 ?');
    expect(textWidth('AV', 10)).toBeCloseTo(13.34, 2);
  });
});
