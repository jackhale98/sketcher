// THROWAWAY SPIKE. Custom Canvas 2D renderer with a uniform-grid spatial index.
import type { Renderer, Stroke, View } from './scene.ts';

const CELL = 0.05; // m

export function createCanvas2D(host: HTMLElement, strokes: Stroke[]): Renderer {
  const canvas = document.createElement('canvas');
  canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%';
  host.appendChild(canvas);
  const ctx = canvas.getContext('2d', { alpha: false })!;

  // Spatial index: cell key -> stroke indices.
  const grid = new Map<string, number[]>();
  strokes.forEach((s, i) => {
    for (let gx = Math.floor(s.minX / CELL); gx <= Math.floor(s.maxX / CELL); gx++) {
      for (let gy = Math.floor(s.minY / CELL); gy <= Math.floor(s.maxY / CELL); gy++) {
        const key = `${gx},${gy}`;
        const list = grid.get(key);
        if (list) list.push(i);
        else grid.set(key, [i]);
      }
    }
  });
  // Paths in world coordinates, built once; zoom/pan are a transform.
  const paths = strokes.map((s) => {
    const p = new Path2D();
    p.moveTo(s.pts[0]!, s.pts[1]!);
    for (let j = 2; j < s.pts.length; j += 2) p.lineTo(s.pts[j]!, s.pts[j + 1]!);
    return p;
  });
  const stamp = new Uint32Array(strokes.length);
  let frame = 0;

  function query(minX: number, minY: number, maxX: number, maxY: number, out: number[]) {
    frame++;
    for (let gx = Math.floor(minX / CELL); gx <= Math.floor(maxX / CELL); gx++) {
      for (let gy = Math.floor(minY / CELL); gy <= Math.floor(maxY / CELL); gy++) {
        const list = grid.get(`${gx},${gy}`);
        if (!list) continue;
        for (const i of list) {
          if (stamp[i] === frame) continue;
          stamp[i] = frame;
          const s = strokes[i]!;
          if (s.maxX < minX || s.minX > maxX || s.maxY < minY || s.minY > maxY) continue;
          out.push(i);
        }
      }
    }
  }

  const visible: number[] = [];
  return {
    name: 'Canvas 2D + grid index',
    render(v) {
      const dpr = window.devicePixelRatio || 1;
      const W = Math.round(v.w * dpr);
      const H = Math.round(v.h * dpr);
      if (canvas.width !== W || canvas.height !== H) {
        canvas.width = W;
        canvas.height = H;
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = '#f3f0e8';
      ctx.fillRect(0, 0, W, H);
      const halfW = v.w / 2 / v.k;
      const halfH = v.h / 2 / v.k;
      visible.length = 0;
      query(v.cx - halfW, v.cy - halfH, v.cx + halfW, v.cy + halfH, visible);
      const k = v.k * dpr;
      ctx.setTransform(k, 0, 0, -k, (v.w / 2 - v.cx * v.k) * dpr, (v.h / 2 + v.cy * v.k) * dpr);
      ctx.strokeStyle = '#1f1d1a';
      ctx.lineWidth = 1.5 / v.k; // constant 1.5 CSS px
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (const i of visible) ctx.stroke(paths[i]!);
    },
    hitTest(v, sx, sy, tolPx) {
      const wx = v.cx + (sx - v.w / 2) / v.k;
      const wy = v.cy - (sy - v.h / 2) / v.k;
      const tol = tolPx / v.k;
      const cand: number[] = [];
      query(wx - tol, wy - tol, wx + tol, wy + tol, cand);
      let best = -1;
      let bestD = tol * tol;
      for (const i of cand) {
        const p = strokes[i]!.pts;
        for (let j = 0; j + 3 < p.length; j += 2) {
          const ax = p[j]!,
            ay = p[j + 1]!,
            bx = p[j + 2]!,
            by = p[j + 3]!;
          const dx = bx - ax,
            dy = by - ay;
          const t = Math.max(0, Math.min(1, ((wx - ax) * dx + (wy - ay) * dy) / (dx * dx + dy * dy || 1)));
          const ex = ax + t * dx - wx,
            ey = ay + t * dy - wy;
          const d = ex * ex + ey * ey;
          if (d <= bestD) {
            bestD = d;
            best = i;
          }
        }
      }
      return best;
    },
    destroy() {
      canvas.remove();
    },
  };
}
