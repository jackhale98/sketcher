import { describe, expect, it } from 'vitest';
import {
  bodyPointToWorld,
  fitBox,
  lengthToScreen,
  panBy,
  pxPerMetre,
  resize,
  screenToWorld,
  worldToDeviceMatrix,
  worldToScreen,
  zoomAbout,
  type ViewTransform,
} from '../src/coords.ts';

const view: ViewTransform = {
  centerX: 0.1,
  centerY: -0.05,
  zoom: 2,
  metresPerCssPx: 0.00025,
  width: 800,
  height: 600,
};

const close = (a: number, b: number, tol = 1e-9) => expect(Math.abs(a - b)).toBeLessThanOrEqual(tol);

describe('screen/world transforms', () => {
  it('maps the world centre to the viewport centre', () => {
    const s = worldToScreen(view, view.centerX, view.centerY);
    close(s.x, 400);
    close(s.y, 300);
  });

  it('flips y: world up is screen up (smaller screen y)', () => {
    const above = worldToScreen(view, view.centerX, view.centerY + 0.01);
    expect(above.y).toBeLessThan(300);
    const right = worldToScreen(view, view.centerX + 0.01, view.centerY);
    expect(right.x).toBeGreaterThan(400);
  });

  it('uses nominal scale × zoom: 1 CSS px at 100% = 0.25 mm', () => {
    expect(pxPerMetre({ ...view, zoom: 1 })).toBeCloseTo(4000, 9);
    close(lengthToScreen({ ...view, zoom: 1 }, 0.00025), 1);
  });

  it('round-trips screen → world → screen', () => {
    for (const [sx, sy] of [
      [0, 0],
      [800, 600],
      [123.4, 567.8],
      [-50, 1e4],
    ] as const) {
      const w = screenToWorld(view, sx, sy);
      const s = worldToScreen(view, w.x, w.y);
      close(s.x, sx, 1e-7);
      close(s.y, sy, 1e-7);
    }
  });

  it('zoomAbout keeps the world point under the cursor fixed', () => {
    const before = screenToWorld(view, 650, 120);
    const z = zoomAbout(view, 650, 120, 1.7);
    const after = screenToWorld(z, 650, 120);
    close(after.x, before.x, 1e-12);
    close(after.y, before.y, 1e-12);
    expect(z.zoom).toBeCloseTo(3.4, 12);
  });

  it('panBy moves content with the pointer', () => {
    const w = screenToWorld(view, 300, 300);
    const p = panBy(view, 25, -40);
    const s = worldToScreen(p, w.x, w.y);
    close(s.x, 325, 1e-9);
    close(s.y, 260, 1e-9);
  });

  it('resize keeps the world centre and scale', () => {
    const r = resize(view, 390, 844);
    const s = worldToScreen(r, view.centerX, view.centerY);
    close(s.x, 195);
    close(s.y, 422);
    expect(pxPerMetre(r)).toBe(pxPerMetre(view));
  });

  it('device matrix agrees with worldToScreen × dpr', () => {
    const dpr = 2.625;
    const [a, b, c, d, e, f] = worldToDeviceMatrix(view, dpr);
    for (const [x, y] of [
      [0, 0],
      [0.13, 0.02],
      [-0.4, 0.3],
    ] as const) {
      const s = worldToScreen(view, x, y);
      close(a * x + c * y + e, s.x * dpr, 1e-7);
      close(b * x + d * y + f, s.y * dpr, 1e-7);
    }
  });

  it('fitBox frames a box inside the margins', () => {
    const v = fitBox(view, { minX: -0.02, minY: -0.01, maxX: 0.14, maxY: 0.09 }, 20);
    const lo = worldToScreen(v, -0.02, -0.01);
    const hi = worldToScreen(v, 0.14, 0.09);
    expect(lo.x).toBeGreaterThanOrEqual(20 - 1e-9);
    expect(hi.x).toBeLessThanOrEqual(780 + 1e-9);
    expect(hi.y).toBeGreaterThanOrEqual(20 - 1e-9);
    expect(lo.y).toBeLessThanOrEqual(580 + 1e-9);
  });

  it('bodyPointToWorld rotates then translates', () => {
    const w = bodyPointToWorld({ x: 1, y: 2, theta: Math.PI / 2 }, 0.5, 0);
    close(w.x, 1);
    close(w.y, 2.5);
  });
});
