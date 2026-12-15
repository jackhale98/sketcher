import { mkdirSync, writeFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { details, gesture, savedDoc, tool } from './helpers';

/**
 * Recordings for the landing page (public/about). Not a test: run with LANDING_SHOTS=1 on the
 * desktop project. Each mechanism is drawn in the app with the pen and the Line tool, made into
 * parts, joined with the Joint tool and driven; the frames are the app's own canvas. Nothing is
 * staged or redrawn. `python3 scripts/landing_animations.py` turns the frames into looping videos
 * (H.264 MP4 and VP9 WebM, 30 frames a second) and still posters.
 */
test.skip(!process.env.LANDING_SHOTS, 'landing page recordings only');
test.use({ viewport: { width: 940, height: 720 }, deviceScaleFactor: 1.5 });
test.setTimeout(240_000);

type Pt = [number, number];
/** The recorded window of the canvas (CSS px): clear of the tool rail and the motion panel. */
const BOX = { x: 330, y: 84, w: 540, h: 285 };
const P = (x: number, y: number): Pt => [BOX.x + x, BOX.y + y];

const wobble = (a: Pt, b: Pt, amp = 1.6, n = 16): Pt[] =>
  Array.from({ length: n + 1 }, (_, k) => {
    const t = k / n;
    const e = k === 0 || k === n ? 0 : amp * Math.sin(k * 2.3) * Math.sin((Math.PI * k) / n);
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const l = Math.hypot(dx, dy);
    return [a[0] + dx * t - (dy / l) * e, a[1] + dy * t + (dx / l) * e];
  });
const circlePts = (c: Pt, r: number, from = 0): Pt[] =>
  Array.from({ length: 49 }, (_, k) => {
    const t = from + (2 * Math.PI * k) / 48;
    const rr = r + 0.8 * Math.sin(k * 1.7);
    return [c[0] + rr * Math.cos(t), c[1] - rr * Math.sin(t)];
  });
const mid = (a: Pt, b: Pt, f = 0.5): Pt => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];

class Recorder {
  n = 0;
  constructor(
    private page: Page,
    readonly dir: string,
  ) {
    mkdirSync(dir, { recursive: true });
  }
  /** A frame: shown for `holdMs` (drawing steps), or one video frame when 0 (motion). */
  async shot(holdMs = 0) {
    await this.page.waitForTimeout(holdMs ? 120 : 60);
    const name = `${this.dir}/f${String(this.n++).padStart(3, '0')}${holdMs ? `-h${holdMs}` : ''}.png`;
    const c = (await this.page.getByTestId('sketch-canvas').boundingBox())!;
    await this.page.screenshot({
      path: name,
      clip: { x: c.x + BOX.x, y: c.y + BOX.y, width: BOX.w, height: BOX.h },
    });
  }
}

async function start(page: Page, title: string) {
  await page.goto('/');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 10_000 });
  await page.getByTestId('open-settings').click();
  await page.getByLabel('Scale for the new sketch').selectOption({ label: 'Drawn at 1:1' });
  await page.getByTestId('new-sketch').click();
  await page.getByTestId('open-settings').click();
  const t = page.getByTestId('settings').getByRole('textbox', { name: 'Title' });
  await t.fill(title);
  await t.press('Tab');
  await page.getByRole('button', { name: 'Close' }).click();
  // Put the sheet's origin marker outside the recorded window.
  await page.getByTestId('set-origin').click();
  await gesture(page, [[120, 520]], { kind: 'mouse', id: 1 });
  await page.keyboard.press('Escape');
}
const pen = async (page: Page, pts: Pt[]) => {
  await tool(page, 'pen');
  await gesture(page, pts, { kind: 'pen', id: 3 });
};
const straight = async (page: Page, a: Pt, b: Pt) => {
  await tool(page, 'line');
  await gesture(page, [a, mid(a, b), b], { kind: 'pen', id: 3, alt: true });
};
/** Make part from the strokes under these points (Shift adds to the selection). */
async function part(page: Page, ...at: Pt[]) {
  await tool(page, 'select');
  await page.keyboard.press('Escape');
  for (const [i, p] of at.entries()) await gesture(page, [p], { kind: 'mouse', id: 1, shift: i > 0 });
  await details(page);
  await page.getByTestId('make-part').click();
  await page.keyboard.press('Escape');
}
async function joint(page: Page, mode: string, ...taps: Pt[]) {
  await tool(page, 'joint');
  await page.locator(`[data-joint-mode="${mode}"]`).click();
  for (const p of taps) await gesture(page, [p], { kind: 'mouse', id: 1 });
}
async function trace(page: Page, at: Pt) {
  await tool(page, 'measure');
  await page.locator('[data-measure-mode="position"]').click();
  await gesture(page, [at], { kind: 'mouse', id: 1 });
}
/** Drive the joint listed as `name` on the part under `at`, over [from, to] in the panel's units. */
async function drive(
  page: Page,
  at: Pt,
  name: RegExp,
  from: number | null,
  to: number | ((from: number) => number),
  steps: number,
) {
  await tool(page, 'select');
  await page.keyboard.press('Escape');
  await gesture(page, [at], { kind: 'mouse', id: 1 });
  await details(page);
  await page
    .getByTestId('part-joints')
    .getByRole('listitem')
    .filter({ hasText: name })
    .first()
    .getByTestId('drive-joint')
    .click();
  const f = from ?? Number(await page.getByTestId('motion-from').inputValue());
  await page.getByTestId('motion-from').fill(String(f));
  await page.getByTestId('motion-to').fill(String(typeof to === 'function' ? to(f) : to));
  await page.getByTestId('motion-steps').fill(String(steps));
  await page.getByTestId('motion-apply').click();
  await expect(page.getByTestId('study-stop')).toHaveCount(0);
  await page.keyboard.press('Escape');
}
/**
 * Record every step of the motion. A full turn loops (its last step is its first, so it is left
 * out); a motion over part of a range plays out and back, so the video never jumps.
 */
async function play(page: Page, rec: Recorder, steps: number, cycle: 'loop' | 'pingpong') {
  // The motion panel is not part of the drawing: hidden while the canvas is recorded.
  await page.addStyleTag({ content: '[data-testid="study-panel"] { opacity: 0; }' });
  // Nothing selected and no pointer over the drawing: only the mechanism and its traces show.
  await tool(page, 'select');
  await gesture(page, [P(8, 8)], { kind: 'mouse', id: 1 });
  await page.mouse.move(2, 2);
  const first = rec.n;
  for (let i = 0; i <= steps; i++) {
    await page.getByTestId('study-slider').fill(String(i));
    await rec.shot();
  }
  writeFileSync(`${rec.dir}/motion.json`, JSON.stringify({ first, cycle }));
}
const out = (name: string) => `test-results/landing/${name}`;

test.describe('recordings', () => {
  test.beforeEach(({}, info) => test.skip(info.project.name !== 'desktop', 'desktop only'));

  test('hero: a six-bar from strokes to motion', async ({ page }) => {
    await start(page, 'Pump linkage');
    const rec = new Recorder(page, out('hero'));
    // Crank 40, coupler 150, rocker 120 (Grashof); a rod of 120 to a block on a guide. ×1.25.
    const k = 1.25;
    const q = (x: number, y: number): Pt => P(70 + k * (x - 40), 40 + k * (y - 230));
    const A = q(60, 380);
    const B = q(200, 380);
    const C1 = q(60, 340);
    const d = Math.hypot(B[0] - C1[0], B[1] - C1[1]);
    const [cl, rl, rod] = [150 * k, 120 * k, 120 * k];
    const a = (cl ** 2 - rl ** 2 + d * d) / (2 * d);
    const h = Math.sqrt(cl ** 2 - a * a);
    const ux = (B[0] - C1[0]) / d;
    const uy = (B[1] - C1[1]) / d;
    const C2: Pt = [C1[0] + a * ux + h * uy, C1[1] + a * uy - h * ux];
    const gy = q(0, 280)[1];
    const S: Pt = [C2[0] + Math.sqrt(rod ** 2 - (gy - C2[1]) ** 2), gy];
    await rec.shot(500);
    for (const [u, v] of [
      [q(30, 394), q(230, 394)],
      [A, C1],
      [C1, C2],
      [C2, B],
      [C2, S],
    ] as [Pt, Pt][]) {
      await pen(page, wobble(u, v));
      await rec.shot(250);
    }
    await straight(page, [S[0] - 60, gy + 17], [S[0] + 60, gy + 17]);
    await tool(page, 'circle');
    await gesture(page, [S, [S[0] + 14, S[1]]], { kind: 'pen', id: 3, alt: true });
    await rec.shot(500);
    for (const p of [mid(A, C1), mid(C1, C2), mid(C2, B), mid(C2, S), [S[0], S[1] + 14] as Pt]) {
      await part(page, p);
      await rec.shot(220);
    }
    await tool(page, 'joint');
    await page.locator('[data-joint-mode="pin"]').click();
    for (const p of [A, C1, C2, B, S]) {
      await gesture(page, [p], { kind: 'mouse', id: 1 });
      await rec.shot(220);
    }
    await joint(page, 'slider', [S[0] + 14, S[1]], [S[0] + 45, gy + 17]);
    await expect(page.getByTestId('mechanism-status')).toHaveText('1 DOF');
    await rec.shot(500);
    await trace(page, mid(C1, C2));
    await drive(page, mid(A, C1), /Pin to ground/, 0, 360, 180);
    await play(page, rec, 180, 'loop');
  });

  test('quick-return crank', async ({ page }) => {
    await start(page, 'Quick-return crank');
    const rec = new Recorder(page, out('quick'));
    const O = P(270, 258);
    const C = P(270, 150);
    const r = 60;
    const pin: Pt = [C[0] + r * Math.sin(Math.PI / 6), C[1] - r * Math.cos(Math.PI / 6)];
    const u = [
      (pin[0] - O[0]) / Math.hypot(pin[0] - O[0], pin[1] - O[1]),
      (pin[1] - O[1]) / Math.hypot(pin[0] - O[0], pin[1] - O[1]),
    ];
    const L: Pt = [O[0] + 250 * u[0]!, O[1] + 250 * u[1]!];
    await straight(page, O, L); // the slotted lever
    await pen(page, wobble(C, pin, 1));
    await part(page, mid(O, L, 0.3));
    await part(page, mid(C, pin));
    await joint(page, 'pin', C, O);
    await joint(page, 'slot', pin, mid(O, L, 0.85));
    await expect(page.getByTestId('mechanism-status')).toHaveText('1 DOF');
    await trace(page, L);
    await drive(page, mid(C, pin), /Pin to ground/, 0, 360, 180);
    await play(page, rec, 180, 'loop');
  });

  test('Watt linkage', async ({ page }) => {
    await start(page, "Watt's linkage");
    const rec = new Recorder(page, out('watt'));
    const A = P(60, 120);
    const B = P(230, 120);
    const C = P(250, 240);
    const D = P(420, 240);
    await pen(page, wobble(A, B));
    await pen(page, wobble(B, C, 1));
    await pen(page, wobble(C, D));
    await part(page, mid(A, B));
    await part(page, mid(B, C));
    await part(page, mid(C, D));
    await joint(page, 'pin', A, B, C, D);
    await expect(page.getByTestId('mechanism-status')).toHaveText('1 DOF');
    await trace(page, mid(B, C));
    await drive(page, mid(A, B), /Pin to ground/, -22, 22, 75);
    await play(page, rec, 75, 'pingpong');
  });

  test('Scotch yoke', async ({ page }) => {
    await start(page, 'Scotch yoke');
    const rec = new Recorder(page, out('yoke'));
    const C = P(130, 135);
    const pin = P(190, 135);
    await straight(page, P(190, 15), P(190, 235)); // the yoke's slot
    await pen(page, wobble(P(190, 235), P(470, 235))); // its rod
    await straight(page, P(150, 260), P(520, 260)); // the guide, on the ground
    await pen(page, wobble(C, pin, 1));
    await part(page, P(190, 45), P(400, 235));
    await part(page, mid(C, pin));
    await joint(page, 'pin', C);
    await joint(page, 'slider', P(400, 235), P(480, 260));
    await joint(page, 'slot', pin, P(190, 65));
    await expect(page.getByTestId('mechanism-status')).toHaveText('1 DOF');
    await drive(page, mid(C, pin), /Pin to ground/, 0, 360, 180);
    await play(page, rec, 180, 'loop');
  });

  test('trammel', async ({ page }) => {
    await start(page, 'Trammel');
    const rec = new Recorder(page, out('trammel'));
    const O = P(240, 190);
    const L = 100;
    const t0 = (40 * Math.PI) / 180;
    const A: Pt = [O[0] + L * Math.cos(t0), O[1]];
    const B: Pt = [O[0], O[1] - L * Math.sin(t0)];
    const pen0: Pt = mid(A, B, 1.45);
    await straight(page, P(40, 190), P(440, 190));
    await straight(page, P(240, 20), P(240, 350));
    await pen(page, wobble(A, pen0, 1.2));
    await part(page, mid(A, B, 0.3));
    await joint(page, 'slot', A, P(400, 190));
    await joint(page, 'slot', B, P(240, 320));
    await expect(page.getByTestId('mechanism-status')).toHaveText('1 DOF');
    await trace(page, pen0);
    // A's travel along its groove, in mm, from where it is to well across the centre.
    const mmPerPx = await pxScale(page);
    await drive(page, mid(A, B, 0.3), /in slot.*/, null, (f) => +(f - 150 * mmPerPx).toFixed(2), 75);
    await play(page, rec, 75, 'pingpong');
  });

  test('lazy tongs', async ({ page }) => {
    await start(page, 'Lazy tongs');
    const rec = new Recorder(page, out('tongs'));
    const w = 40;
    const h = 40;
    const x0 = 40;
    const cy = 170;
    await straight(page, P(x0, cy - 130), P(x0, cy + 120)); // the handle groove, on the ground
    for (let k = 0; k < 3; k++) {
      const xa = x0 + 2 * w * k;
      await pen(page, wobble(P(xa, cy + h), P(xa + 2 * w, cy - h), 1.2));
      await pen(page, wobble(P(xa, cy - h), P(xa + 2 * w, cy + h), 1.2));
    }
    for (let k = 0; k < 3; k++) {
      const xa = x0 + 2 * w * k;
      await part(page, P(xa + w * 0.4, cy + h * 0.6));
      await part(page, P(xa + w * 0.4, cy - h * 0.6));
    }
    const pins: Pt[] = [];
    for (let k = 0; k < 3; k++) pins.push(P(x0 + 2 * w * k + w, cy));
    for (let k = 1; k < 3; k++) pins.push(P(x0 + 2 * w * k, cy - h), P(x0 + 2 * w * k, cy + h));
    pins.push(P(x0, cy + h));
    await joint(page, 'pin', ...pins);
    await joint(page, 'slot', P(x0, cy - h), P(x0, cy - 110));
    await expect(page.getByTestId('mechanism-status')).toHaveText('1 DOF');
    await trace(page, P(x0 + 6 * w, cy - h));
    const mmPerPx = await pxScale(page, 250);
    await drive(
      page,
      P(x0 + w * 0.4, cy - h * 0.6),
      /in slot/,
      null,
      (f) => +(f + 60 * mmPerPx).toFixed(2),
      60,
    );
    await play(page, rec, 60, 'pingpong');
  });

  test('pantograph on a drawn circle', async ({ page }) => {
    await start(page, 'Pantograph');
    const rec = new Recorder(page, out('panto'));
    const O = P(60, 258);
    const T = P(190, 186);
    const Pp: Pt = [O[0] + 2 * (T[0] - O[0]), O[1] + 2 * (T[1] - O[1])];
    const len = 175;
    const dd = Math.hypot(Pp[0] - O[0], Pp[1] - O[1]);
    const m = mid(O, Pp);
    const hh = Math.sqrt(len * len - (dd / 2) ** 2);
    const B: Pt = [m[0] + (hh * (Pp[1] - O[1])) / dd, m[1] - (hh * (Pp[0] - O[0])) / dd];
    const D = mid(O, B);
    const E = mid(B, Pp);
    // The tracer's path: a circle drawn with the pen, on the ground.
    const r = 36;
    await pen(page, circlePts([T[0] - r, T[1]], r, Math.PI)); // starts across from the tracer
    await pen(page, wobble(O, B, 1.2));
    await pen(page, wobble(B, Pp, 1.2));
    await pen(page, wobble(D, T, 1));
    await pen(page, wobble(T, E, 1));
    await part(page, mid(O, B, 0.3));
    await part(page, mid(B, Pp, 0.7));
    await part(page, mid(D, T, 0.4));
    await part(page, mid(T, E, 0.6));
    await joint(page, 'pin', O, B, D, E, T);
    await joint(page, 'curved', T, [T[0] - 2 * r, T[1]]);
    await expect(page.getByTestId('mechanism-status')).toHaveText('1 DOF');
    await trace(page, Pp);
    const mmPerPx = await pxScale(page, 2 * r);
    await drive(page, mid(D, T, 0.4), /curved slot/i, 0, +(2 * Math.PI * r * mmPerPx).toFixed(2), 144);
    await play(page, rec, 144, 'loop');
  });
});

/** Millimetres per CSS pixel at the current zoom: the first Line-tool line against its drawn length. */
async function pxScale(page: Page, drawnPx = 400): Promise<number> {
  const d = (await savedDoc(page)) as unknown as {
    sketch: {
      primitives: { kind: string; start: { x: number; y: number }; end: { x: number; y: number } }[];
      strokes: { samples: number[] }[];
    };
  };
  const s = d.sketch.primitives.find((x) => x.kind === 'segment');
  if (s) return (Math.hypot(s.end.x - s.start.x, s.end.y - s.start.y) * 1000) / drawnPx;
  // No line: the first stroke's width across (a drawn circle: its diameter).
  const xs = d.sketch.strokes[0]!.samples.filter((_, i) => i % 4 === 0);
  return ((Math.max(...xs) - Math.min(...xs)) * 1000) / drawnPx;
}
