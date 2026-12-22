import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import type { Measurement } from '@mechsketch/schema';
import { applyCommand } from '../src/commands.ts';
import { drawingBox, drawingShapes, exportShapes, shapesBox } from '../src/export-drawing.ts';
import { snapshotPdf } from '../src/export-pdf.ts';
import { pdfText, textWidth } from '../src/helvetica.ts';
import { drawingSvg } from '../src/export-svg.ts';
import { ulid } from '../src/ids.ts';
import type { StudyResult } from '../src/study.ts';
import { docWith, seg, stroke, sweepFixture } from './helpers.ts';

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

describe('exports with the study: traces and positions', () => {
  it('a point trace over the sweep, and the moving part at evenly spread steps, under the drawing', () => {
    const { d, r } = sweepFixture();
    const shapes = exportShapes(d, r, { traces: true, positions: 3 });
    const traces = shapes.filter((s) => s.kind === 'trace');
    expect(traces).toHaveLength(1);
    const pts = traces[0]!.kind === 'trace' ? traces[0]!.points : [];
    expect(pts).toHaveLength(11);
    expect(pts[0]!.y).toBeCloseTo(0, 12);
    expect(pts[10]!.y).toBeCloseTo(0.01, 12);
    // Ghosts: the pin's circle at steps 0, 5 and 10 (the bar does not move, so it has none).
    const ghosts = shapes.filter((s) => s.ghost);
    expect(ghosts.map((g) => (g.kind === 'circle' ? +g.center.y.toFixed(6) : g.kind))).toEqual([
      0, 0.005, 0.01,
    ]);
    expect(shapes.findIndex((s) => s.ghost)).toBe(0);
    expect(shapes.at(-1)!.kind).toBe('trace');
    expect(shapesBox(shapes).maxY).toBeCloseTo(0.02, 9);
  });

  it('a full turn is not drawn twice: its last step is its first', () => {
    const { d, r: r0 } = sweepFixture();
    const r: StudyResult = { ...r0, frames: [...r0.frames.slice(0, 8), r0.frames[0]!] };
    const ys = exportShapes(d, r, { traces: false, positions: 4 })
      .filter((s) => s.ghost)
      .map((g) => (g.kind === 'circle' ? +(g.center.y * 1000).toFixed(6) : NaN));
    expect(ys).toEqual([0, 2, 4, 6]);
  });

  it('an unsolved step breaks the trace and has no ghost; none without the options or a study', () => {
    const { d, r: r0 } = sweepFixture();
    const r: StudyResult = {
      ...r0,
      frames: r0.frames.map((f, i) => (i === 5 ? null : f)),
      probes: new Map(
        [...r0.probes].map(([id, l]) => [
          id,
          l.map((e, i) => (i === 5 ? { id, broken: false, scalar: null, status: null } : e)),
        ]),
      ),
    };
    const shapes = exportShapes(d, r, { traces: true, positions: 3 });
    expect(
      shapes.filter((s) => s.kind === 'trace').map((s) => (s.kind === 'trace' ? s.points.length : 0)),
    ).toEqual([5, 5]);
    expect(shapes.filter((s) => s.ghost)).toHaveLength(2);
    expect(exportShapes(d, r, { traces: false, positions: 0 })).toEqual(drawingShapes(d));
    expect(exportShapes(d, null, { traces: true, positions: 8 })).toEqual(drawingShapes(d));
  });

  it('SVG and PDF draw them: classed in the SVG, tinted in the PDF', () => {
    const { d, r } = sweepFixture();
    const shapes = exportShapes(d, r, { traces: true, positions: 3 });
    const svg = drawingSvg(d, INFO, { box: shapesBox(shapes), shapes });
    expect(svg.match(/class="trace"/g)).toHaveLength(1);
    expect(svg.match(/class="ghost"/g)).toHaveLength(3);
    execFileSync('python3', ['-c', 'import sys,xml.etree.ElementTree as E; E.fromstring(sys.stdin.read())'], {
      input: svg,
    });
    const pdf = String.fromCharCode(...snapshotPdf(d, INFO, { box: shapesBox(shapes), shapes }));
    expect(pdf).toContain('0.78 0.33 0.24 RG');
    expect(pdf).toContain('0.76 0.8 0.83 RG');
  });
});

describe('notes in exports', () => {
  it('SVG text stays upright and escaped; the PDF writes it as text', () => {
    let d = drawing();
    d = { ...d, annotations: [{ id: ulid(), text: 'Fit <here> & (check)', at: { x: 0.02, y: 0.01 } }] };
    const svg = drawingSvg(d, INFO, { box: drawingBox(d), margin: 0.005 });
    expect(svg).toContain('>Fit &lt;here&gt; &amp; (check)</text>');
    expect(svg).toMatch(/<text x="[\d.]+" y="-[\d.]+"/);
    execFileSync('python3', ['-c', 'import sys,xml.etree.ElementTree as E; E.fromstring(sys.stdin.read())'], {
      input: svg,
    });
    const pdf = String.fromCharCode(...snapshotPdf(d, INFO, { box: drawingBox(d) }));
    expect(pdf).toContain('(Fit <here> & \\(check\\)) Tj');
  });
});

describe('layers in exports (ADR-016)', () => {
  it('hidden layers are left out; colours carry over; a parked option is faint; the PDF has a legend', () => {
    let d = drawing();
    const [a, b, c] = [ulid(), ulid(), ulid()];
    d = {
      ...d,
      layers: [
        { id: a, name: 'Frame', visible: true, locked: false, inMechanism: true },
        {
          id: b,
          name: 'Option A',
          color: '#2f6db5',
          visible: true,
          locked: false,
          inMechanism: false,
          alternative: true,
        },
        { id: c, name: 'Sketchy', visible: false, locked: false, inMechanism: true },
      ],
      sketch: {
        strokes: d.sketch.strokes.map((s) => ({ ...s, layerId: c })),
        primitives: d.sketch.primitives.map((p, i) => ({ ...p, layerId: i ? a : b })),
      },
    };
    const shapes = drawingShapes(d);
    expect(shapes.map((s) => s.kind)).toEqual(['line', 'arc']);
    expect(shapes[0]).toMatchObject({ color: '#2f6db5', faded: true });
    const svg = drawingSvg(d, INFO, { box: drawingBox(d) });
    expect(svg).toContain('opacity="0.35"');
    expect(svg).toContain('stroke="#2f6db5"');
    expect(svg).toContain('<ms:layers>Frame; Option A (not in use)</ms:layers>');
    const pdf = String.fromCharCode(...snapshotPdf(d, INFO, { box: drawingBox(d) }));
    expect(pdf).toContain('(Option A \\(not in use\\)) Tj');
    expect(pdf).toContain('(Frame) Tj');
  });
});

describe('text in the exports', () => {
  it('writes every WinAnsi character, spells out or bares the ones it lacks', () => {
    expect(pdfText('Größe Ø20 é')).toBe('Gr\\366\\337e \\33020 \\351');
    expect(pdfText('e\u0301')).toBe('\\351'); // a letter and its accent typed apart
    expect(pdfText('– — ’ “ ” € • …')).toBe('\\226 \\227 \\222 \\223 \\224 \\200 \\225 \\205');
    expect(pdfText('Ő x−1 θ')).toBe('O x-1 ?');
    expect(textWidth('é', 10)).toBe(textWidth('e', 10));
    expect(textWidth('Ø', 1000)).toBe(778);
    expect(textWidth('≥', 10)).toBe(textWidth('>=', 10));
  });

  const noted = (at: { x: number; y: number }, declaredRatio?: number) => {
    const d = drawing();
    return {
      ...d,
      ...(declaredRatio ? { scale: { status: 'declared' as const, nominalMetresPerCssPx: 0.00025 } } : {}),
      annotations: [{ id: ulid(), text: 'Pivot axis, press fit, 40 characters...', at }],
    };
  };
  // At the right edge, and in the top and bottom corners, of the drawing.
  const corners = () => {
    const b = drawingBox(drawing());
    return [
      { x: b.maxX, y: (b.minY + b.maxY) / 2 },
      { x: b.maxX, y: b.maxY },
      { x: b.maxX, y: b.minY },
    ];
  };

  it.each([undefined, 1])('SVG: the page holds the whole text of a note at the edge (scale %s)', (ratio) => {
    for (const at of corners()) {
      const d = noted(at, ratio);
      const svg = drawingSvg(d, INFO, { box: drawingBox(d) });
      const [x0, y0, w, h] = /viewBox="([^"]+)"/.exec(svg)![1]!.split(' ').map(Number) as number[];
      const m = /<text x="([^"]+)" y="([^"]+)"[^>]*font-size="([^"]+)"/.exec(svg)!;
      const [x, y, size] = [Number(m[1]), Number(m[2]), Number(m[3])];
      expect(x + textWidth(d.annotations[0]!.text, size)).toBeLessThanOrEqual(x0! + w!);
      expect(y - 0.72 * size).toBeGreaterThanOrEqual(y0! - 1e-3);
      expect(y + 0.21 * size).toBeLessThanOrEqual(y0! + h! + 1e-3);
    }
  });

  it.each([undefined, 1])('PDF: the text of a note at the edge is inside the clip (scale %s)', (ratio) => {
    for (const at of corners()) {
      const d = noted(at, ratio);
      const pdf = String.fromCharCode(...snapshotPdf(d, INFO, { box: drawingBox(d) }));
      const [cx, cy, cw, ch] = /q\n([\d.]+) ([\d.]+) ([\d.]+) ([\d.]+) re W n/
        .exec(pdf)!
        .slice(1)
        .map(Number) as number[];
      const m = /BT \/F1 8 Tf ([\d.]+) ([\d.]+) Td \(Pivot axis/.exec(pdf)!;
      const [x, y] = [Number(m[1]), Number(m[2])];
      expect(x).toBeGreaterThan(cx!);
      expect(x + textWidth(d.annotations[0]!.text, 8)).toBeLessThanOrEqual(cx! + cw!);
      expect(y - 1.7).toBeGreaterThanOrEqual(cy! - 0.01);
      expect(y + 5.8).toBeLessThanOrEqual(cy! + ch! + 0.01);
    }
  });

  it('a note outside the box asked for does not widen the page', () => {
    const d = noted({ x: 1, y: 1 });
    const box = drawingBox(d);
    const view = (doc: typeof d) => /viewBox="([^"]+)"/.exec(drawingSvg(doc, INFO, { box }))![1];
    expect(view(d)).toBe(view({ ...d, annotations: [] }));
  });
});
