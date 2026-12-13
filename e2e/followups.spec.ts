import { expect, test, type Page } from '@playwright/test';
import { addPerformers, drag, openProject, select, state, toPage } from './helpers';

type Hooks = {
  __compas: {
    selectionHandles(): {
      active: boolean;
      rotate: { x: number; y: number };
      scale: { x: number; y: number };
    } | null;
  };
};
const handles = (page: Page) => page.evaluate(() => (window as unknown as Hooks).__compas.selectionHandles());

test.describe('M2 follow-ups', () => {
  test('deleting the set before a curved path re-fits the curve; undo restores it', async ({ page }) => {
    await openProject(page, 'field', 'refit');
    await addPerformers(page, 3);
    const ids = (await state(page)).performers.map((p) => p.id);
    // set 2: move the first performer, set 3: move it again; curve the path into set 3
    await page.getByTestId('tool-select').click();
    await page.getByTestId('set-add').click();
    const p0 = (await state(page)).positions[ids[0]];
    await drag(page, await toPage(page, p0), await toPage(page, { x: p0.x + 10, y: p0.y + 6 }));
    await page.getByTestId('set-add').click();
    const p1 = (await state(page)).positions[ids[0]];
    await drag(page, await toPage(page, p1), await toPage(page, { x: p1.x + 8, y: p1.y - 6 }));
    await select(page, [ids[0]]);
    await page.getByTestId('open-path').click();
    await page.getByTestId('path-curve').click();
    await page.getByTestId('sheet-close').click();
    let s = await state(page);
    const before = s.sets[2].positions[ids[0]];
    expect(before.path).toBe('curve');
    // delete set 2
    await page.getByTestId('set-chip').nth(1).click();
    await page.getByTestId('set-edit').click();
    await page.getByTestId('set-delete').click();
    await page.getByTestId('set-delete-confirm').click();
    s = await state(page);
    expect(s.sets).toHaveLength(2);
    const after = s.sets[1].positions[ids[0]];
    expect(after.path).toBe('curve');
    expect(after.ctrl).toBeDefined();
    expect(after.ctrl).not.toEqual(before.ctrl); // re-fitted to the new origin
    await page.keyboard.press('Control+z');
    await expect.poll(async () => (await state(page)).sets.length).toBe(3);
    expect((await state(page)).sets[2].positions[ids[0]].ctrl).toEqual(before.ctrl);
  });

  test('rotate and scale handles are hidden (and inactive) while the Camino sheet is open', async ({
    page,
  }) => {
    await openProject(page, 'field', 'handles');
    await addPerformers(page, 4);
    const ids = (await state(page)).performers.map((p) => p.id);
    await page.getByTestId('tool-select').click();
    await page.getByTestId('set-add').click();
    await select(page, ids);
    await page.getByTestId('open-path').click();
    await page.getByTestId('path-curve').click();
    await expect.poll(async () => (await handles(page))?.active).toBe(false);
    // a drag where the rotate handle would be does not rotate anything
    const h = (await handles(page))!;
    const before = (await state(page)).positions;
    const usable = h.rotate.y > 0;
    if (usable) await drag(page, h.rotate, { x: h.rotate.x + 80, y: h.rotate.y + 30 });
    const after = (await state(page)).positions;
    // the dots stay put (a drag there may bend a curve, which is what the diamond is for, but never rotates)
    for (const id of ids)
      expect({ x: after[id].x, y: after[id].y }).toEqual({ x: before[id].x, y: before[id].y });
    await page.getByTestId('sheet-close').click();
    await expect.poll(async () => (await handles(page))?.active).toBe(true);
  });

  for (const vp of [
    { name: 'desktop', width: 1280, height: 720 },
    { name: 'phone landscape', width: 915, height: 412 },
  ]) {
    test(`tool rail fits and labels are not clipped (${vp.name})`, async ({ page }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await openProject(page, 'street', 'rail');
      const tools = page.getByRole('toolbar');
      const rail = (await tools.boundingBox())!;
      const btns = page.locator('.tools .tbtn');
      const n = await btns.count();
      expect(n).toBeGreaterThanOrEqual(8);
      for (let i = 0; i < n; i++) {
        const b = (await btns.nth(i).boundingBox())!;
        expect(b.x, `tool ${i} left`).toBeGreaterThanOrEqual(rail.x - 1);
        expect(b.x + b.width, `tool ${i} right`).toBeLessThanOrEqual(rail.x + rail.width + 1);
        expect(b.y + b.height, `tool ${i} bottom`).toBeLessThanOrEqual(vp.height + 1);
        expect(b.width, `tool ${i} width`).toBeGreaterThanOrEqual(44);
        expect(b.height, `tool ${i} height`).toBeGreaterThanOrEqual(44);
        // every tool carries its name for tooltips and screen readers
        expect(await btns.nth(i).getAttribute('title')).toBeTruthy();
        expect(await btns.nth(i).getAttribute('aria-label')).toBeTruthy();
      }
      // visible labels never overflow their button
      const clipped = await page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>('.tools .tbtn small')]
          .filter((s) => s.offsetParent !== null)
          .filter((s) => s.scrollWidth > (s.parentElement as HTMLElement).clientWidth)
          .map((s) => s.textContent),
      );
      expect(clipped).toEqual([]);
      // the last tool ("Vista") is reachable without scrolling
      const last = (await btns.nth(n - 1).boundingBox())!;
      expect(last.y + last.height).toBeLessThanOrEqual(vp.height);
    });
  }
});
