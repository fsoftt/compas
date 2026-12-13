import { expect, test } from '@playwright/test';
import { addPerformers, openProject, select, state, toPage, type Pt } from './helpers';

test.describe('M1 follow-ups', () => {
  test('adding a batch places a spaced block and zooms to it', async ({ page }) => {
    await openProject(page, 'street');
    await addPerformers(page, 12, 'trumpet', false);
    const s = await state(page);
    const pts = Object.values(s.positions);
    expect(pts).toHaveLength(12);
    for (let i = 0; i < pts.length; i++)
      for (let j = i + 1; j < pts.length; j++)
        expect(Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y)).toBeGreaterThanOrEqual(2 - 1e-9);
    // the dots are not a blob: neighbours are at least ~20 css px apart on screen, and all above the sheet
    const sheetTop = (await page.getByTestId('sheet').boundingBox())!.y;
    const sheetBox = (await page.getByTestId('sheet').boundingBox())!;
    const pg = await Promise.all(pts.map((p) => toPage(page, p)));
    let minD = Infinity;
    for (let i = 0; i < pg.length; i++)
      for (let j = i + 1; j < pg.length; j++)
        minD = Math.min(minD, Math.hypot(pg[i].x - pg[j].x, pg[i].y - pg[j].y));
    expect(minD).toBeGreaterThan(18);
    for (const p of pg) {
      const hidden =
        p.x > sheetBox.x &&
        p.x < sheetBox.x + sheetBox.width &&
        p.y > sheetTop &&
        p.y < sheetBox.y + sheetBox.height;
      expect(hidden).toBe(false);
    }
    // a second batch does not overlap the first
    await addPerformers(page, 12, 'tuba', false);
    const all = Object.values((await state(page)).positions);
    expect(all).toHaveLength(24);
    for (let i = 0; i < all.length; i++)
      for (let j = i + 1; j < all.length; j++)
        expect(Math.hypot(all[i].x - all[j].x, all[i].y - all[j].y)).toBeGreaterThanOrEqual(2 - 1e-9);
  });

  test('opening a sheet keeps the selection visible above/beside it and restores the view on close', async ({
    page,
  }) => {
    await openProject(page, 'field');
    await addPerformers(page, 8);
    await page.getByTestId('fit').click();
    const s = await state(page);
    // put the group in the lower part of the canvas by selecting it and moving it there
    const ids = s.performers.map((p) => p.id);
    await select(page, ids);
    // push the group toward the bottom of the canvas (where a phone sheet would cover it)
    const cnv = (await page.getByTestId('venue-canvas').boundingBox())!;
    const c0 = await toPage(page, s.positions[ids[0]]);
    await page.evaluate(
      (d) =>
        (window as unknown as { __compas: { panBy(x: number, y: number): void } }).__compas.panBy(d.x, d.y),
      { x: 0, y: cnv.y + cnv.height * 0.85 - c0.y },
    );
    const v0 = await page.evaluate(() =>
      (window as unknown as { __compas: { view(): unknown } }).__compas.view(),
    );
    await page.getByTestId('open-transform').click();
    const sheet = (await page.getByTestId('sheet').boundingBox())!;
    const s1 = await state(page);
    for (const id of ids) {
      const p: Pt = await toPage(page, s1.positions[id]);
      const inside =
        p.x > sheet.x && p.x < sheet.x + sheet.width && p.y > sheet.y && p.y < sheet.y + sheet.height;
      expect(inside, `dot ${id} hidden under the sheet`).toBe(false);
    }
    await page.getByTestId('sheet-close').click();
    const v1 = await page.evaluate(() =>
      (window as unknown as { __compas: { view(): unknown } }).__compas.view(),
    );
    expect(v1).toEqual(v0);
  });

  test('unsaved edits survive an immediate reload (pagehide snapshot)', async ({ page }) => {
    await openProject(page, 'stage');
    await addPerformers(page, 4);
    await page.evaluate(() => {
      // edit and leave in the same tick, before the debounce or IndexedDB can finish
      (document.querySelector('[data-testid=fit]') as HTMLElement).click();
    });
    await page.getByTestId('open-performers').click();
    await page.getByTestId('perf-count').fill('3');
    await page.getByTestId('perf-add').click();
    await page.reload();
    await page.waitForFunction(() => '__compas' in window);
    // returns to the editor via the project list when the route is not kept: open the project
    await expect.poll(async () => (await state(page)).performers.length).toBe(7);
  });
});
