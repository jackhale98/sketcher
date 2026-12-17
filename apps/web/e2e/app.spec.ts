import { expect, test } from '@playwright/test';

test.describe('solver check (M0)', () => {
  test('solves the four-bar in the WASM worker and matches the closed form', async ({ page }, info) => {
    await page.goto('/#solver-check');
    await expect(page.getByTestId('solver-state')).toHaveText('Converged', { timeout: 15_000 });
    await expect(page.getByTestId('fixture-check')).toContainText('matches closed form');
    await page.screenshot({ path: `test-results/screenshots/${info.project.name}-shell.png` });
  });

  test('steps through angles and switches assembly branch without losing convergence', async ({ page }) => {
    await page.goto('/#solver-check');
    await expect(page.getByTestId('solver-state')).toHaveText('Converged', { timeout: 15_000 });
    for (let i = 0; i < 6; i++) {
      await page.getByRole('button', { name: 'Step forward 15 degrees' }).click();
      await expect(page.getByTestId('fixture-check')).toContainText('matches closed form');
    }
    await page.getByRole('button', { name: 'Crossed' }).click();
    await expect(page.getByTestId('fixture-check')).toContainText('matches closed form');
    await expect(page.getByTestId('solver-state')).toHaveText('Converged');
  });

  test('shows version and commit in the about dialog', async ({ page }) => {
    await page.goto('/#solver-check');
    await page.getByRole('button', { name: /About this build/ }).click();
    await expect(page.getByTestId('app-version')).toHaveText(/^\d+\.\d+\.\d+$/);
    await expect(page.getByTestId('app-commit')).not.toBeEmpty();
  });

  test('benchmark covers the M3 budgets (sampling and drag) in the WASM worker', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'one run is enough; numbers are recorded from desktop');
    test.setTimeout(120_000);
    await page.goto('/#solver-check');
    await expect(page.getByTestId('solver-state')).toHaveText('Converged', { timeout: 15_000 });
    await page.getByRole('button', { name: /About this build/ }).click();
    await page.getByRole('button', { name: 'Run benchmark' }).click();
    const report = page.getByTestId('bench-report');
    await expect(report).toContainText('compound gripper: drag step', { timeout: 100_000 });
    const text = await report.innerText();
    console.log(text);
    // Every sample of both cycles solved (360 each).
    expect(text.match(/\(360 solved\)/g)).toHaveLength(2);
    // The budgets themselves (plan §14.4), as a regression check on this machine.
    const num = (re: RegExp) => [...text.matchAll(re)].map((m) => Number(m[1]));
    const [solveMean] = num(/single solve \(worker\): mean ([\d.]+) ms/g);
    expect(solveMean, 'four-bar single solve').toBeLessThan(0.5);
    for (const c of num(/360-sample cycle with velocities\+accelerations ([\d.]+) ms/g))
      expect(c, '360-sample cycle').toBeLessThan(50);
    const drags = [...text.matchAll(/drag step mean ([\d.]+) ms, worst ([\d.]+) ms/g)];
    expect(drags.length).toBeGreaterThan(0);
    for (const [, mean, worst] of drags) {
      expect(Number(mean), 'drag step, mean').toBeLessThan(4);
      expect(Number(worst), 'drag step, worst').toBeLessThan(4);
    }
  });

  test('works offline after the first visit', { tag: '@browsers' }, async ({ page, context }) => {
    await page.goto('/#solver-check');
    await expect(page.getByTestId('solver-state')).toHaveText('Converged', { timeout: 15_000 });
    // Prompt-mode SW does not claim the first page; once active, the next navigation is served from cache.
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await context.setOffline(true);
    await page.reload();
    await expect(page.getByTestId('solver-state')).toHaveText('Converged', { timeout: 15_000 });
    await expect(page.getByTestId('fixture-check')).toContainText('matches closed form');
    await context.setOffline(false);
  });
});

test.describe('without service workers', () => {
  // Sandboxed hosts and some private modes refuse service workers; the solver must still run.
  test.use({ serviceWorkers: 'block' });
  test('still solves when service worker registration fails', async ({ page }) => {
    await page.goto('/#solver-check');
    await expect(page.getByTestId('solver-state')).toHaveText('Converged', { timeout: 15_000 });
    await page.getByRole('button', { name: 'Step forward 15 degrees' }).click();
    await expect(page.getByTestId('fixture-check')).toContainText('matches closed form');
  });
});

test.describe('device test pages', () => {
  test('ink test page records a stroke and reports platform support', async ({ page }, info) => {
    await page.goto('/ink-test/');
    // Synthetic pen events with pressure (Playwright has no stylus input), plus a palm touch while the pen is down.
    await page.evaluate(() => {
      const c = document.getElementById('c')!;
      const r = c.getBoundingClientRect();
      const ev = (type: string, i: number, pointerType = 'pen', pointerId = 7) =>
        c.dispatchEvent(
          new PointerEvent(type, {
            pointerId,
            pointerType,
            isPrimary: pointerType === 'pen',
            clientX: r.left + 40 + i * 10,
            clientY: r.top + 200 + Math.sin(i / 3) * 30,
            pressure: type === 'pointerup' ? 0 : 0.2 + i * 0.03,
            bubbles: true,
            cancelable: true,
          }),
        );
      ev('pointerdown', 0);
      for (let i = 1; i <= 20; i++) {
        ev('pointermove', i);
        if (i === 10) ev('pointerdown', 10, 'touch', 9);
      }
      ev('pointerup', 21);
    });
    const report = JSON.parse(
      await page.evaluate(() =>
        (window as unknown as { __inkTest: { report(): string } }).__inkTest.report(),
      ),
    );
    expect(report.strokes.length).toBeGreaterThanOrEqual(1);
    expect(report.strokes[0]).toMatchObject({ type: 'pen', samples: 21 });
    expect(report.strokes[0].pressure).not.toBe('none');
    expect(report.session.touchWhilePenDown).toBe(1);
    const names = report.features.map((f: { name: string }) => f.name);
    expect(names).toEqual(
      expect.arrayContaining(['PointerEvent', 'WebAssembly', 'WASM reference types', 'Module workers']),
    );
    await page.screenshot({ path: `test-results/screenshots/${info.project.name}-ink-test.png` });
  });

  test('rendering spike page loads', async ({ page }) => {
    await page.goto('/spikes/rendering/');
    await expect(page.getByRole('button', { name: 'Run both' })).toBeVisible();
  });
});
