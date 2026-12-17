import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * A dense sketch for the performance tests (plan §14.4: pan and zoom with 5,000 strokes):
 * hand-like wobbly strokes of 20 samples, 15–60 mm long, spread over an A2-sized sheet.
 * Deterministic (a fixed seed), so runs compare.
 */
export function denseSketch(strokes = 5000, seed = 7): string {
  const here = dirname(fileURLToPath(import.meta.url));
  const doc = JSON.parse(
    readFileSync(
      join(here, '..', '..', '..', 'packages', 'schema', 'examples', 'valid', 'minimal-empty.json'),
      'utf8',
    ),
  );
  let s = seed;
  const rnd = () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
  const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  const ulid = () => '01' + Array.from({ length: 24 }, () => CROCKFORD[Math.floor(rnd() * 32)]).join('');
  doc.id = ulid();
  doc.title = `Dense sketch (${strokes} strokes)`;
  doc.sketch.strokes = Array.from({ length: strokes }, (_, k) => {
    const x0 = rnd() * 0.594;
    const y0 = rnd() * 0.42;
    const len = 0.015 + rnd() * 0.045;
    const a = rnd() * Math.PI * 2;
    const bend = (rnd() - 0.5) * 0.6;
    const samples: number[] = [];
    for (let i = 0; i < 20; i++) {
      const f = i / 19;
      const ang = a + bend * f;
      const wob = (rnd() - 0.5) * 0.0004;
      samples.push(
        x0 + Math.cos(ang) * len * f - Math.sin(ang) * wob,
        y0 + Math.sin(ang) * len * f + Math.cos(ang) * wob,
        k * 1000 + i * 8,
        0.5,
      );
    }
    return {
      id: ulid(),
      sampleLayout: 'x,y,t,p',
      samples,
      style: { color: '#34312c', width: 0.0005 },
      pointerType: 'pen',
    };
  });
  return JSON.stringify(doc);
}
