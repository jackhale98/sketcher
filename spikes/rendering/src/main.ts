// THROWAWAY SPIKE. Benchmark harness: builds the scene, runs the camera path, reports timing.
import { createCanvas2D } from './canvas2d.ts';
import { createKonva } from './konva.ts';
import { cameraAt, makeStrokes, type Renderer, type Stroke } from './scene.ts';

const stage = document.getElementById('stage')!;
const out = document.getElementById('out') as HTMLPreElement;
const countSel = document.getElementById('count') as HTMLSelectElement;
const results: string[] = [`ua: ${navigator.userAgent}`, `dpr: ${devicePixelRatio}`];

const pct = (xs: number[], p: number) =>
  [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(p * xs.length))]!;
const r1 = (v: number) => v.toFixed(1);

function nextFrame(): Promise<number> {
  return new Promise((res) => requestAnimationFrame(res));
}

async function bench(kind: 'canvas' | 'konva', n: number, frames = 240) {
  stage.innerHTML = '';
  const strokes: Stroke[] = makeStrokes(n);
  const w = stage.clientWidth;
  const h = stage.clientHeight;
  const t0 = performance.now();
  const r: Renderer = kind === 'canvas' ? createCanvas2D(stage, strokes) : createKonva(stage, strokes);
  r.render(cameraAt(0, frames, w, h));
  const setupMs = performance.now() - t0;

  // Frame loop: render time inside the frame and rAF-to-rAF interval.
  const renderMs: number[] = [];
  const intervals: number[] = [];
  let last = await nextFrame();
  for (let f = 0; f < frames; f++) {
    const a = performance.now();
    r.render(cameraAt(f, frames, w, h));
    renderMs.push(performance.now() - a);
    const now = await nextFrame();
    intervals.push(now - last);
    last = now;
  }

  // Hit testing: 500 queries at a mid zoom.
  const v = cameraAt(frames / 8, frames, w, h);
  r.render(v);
  const h0 = performance.now();
  let hits = 0;
  for (let i = 0; i < 500; i++) if (r.hitTest(v, (i * 37) % w, (i * 53) % h, 6) >= 0) hits++;
  const hitMs = (performance.now() - h0) / 500;

  const fps = 1000 / (intervals.reduce((a, b) => a + b, 0) / intervals.length);
  const line =
    `${r.name.padEnd(26)} n=${n}  setup ${r1(setupMs)} ms  render median ${r1(pct(renderMs, 0.5))} / p95 ${r1(pct(renderMs, 0.95))} ms` +
    `  fps ${r1(fps)} (min-frame p95 ${r1(pct(intervals, 0.95))} ms)  hit ${hitMs.toFixed(3)} ms/query (${hits} hits)`;
  results.push(line);
  out.textContent = results.join('\n');
  r.destroy();
  return line;
}

document.getElementById('runCanvas')!.onclick = () => bench('canvas', Number(countSel.value));
document.getElementById('runKonva')!.onclick = () => bench('konva', Number(countSel.value));
document.getElementById('runBoth')!.onclick = async () => {
  await bench('canvas', Number(countSel.value));
  await bench('konva', Number(countSel.value));
};
document.getElementById('copy')!.onclick = () => navigator.clipboard.writeText(results.join('\n'));
out.textContent = results.join('\n');

// For automated runs: window.__spike.bench('canvas', 5000)
(window as unknown as { __spike: unknown }).__spike = { bench };
