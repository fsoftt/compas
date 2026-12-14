import { expect, test, type Page } from '@playwright/test';
import { addPerformers, drag, moveTo, openProject, select, state, toPage } from './helpers';

test.use({
  launchOptions: {
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  },
});
test.setTimeout(60_000);

async function twoSets(page: Page) {
  await openProject(page, 'field', 'Pulido');
  await addPerformers(page, 6);
  await page.getByTestId('fit').click();
  await page.getByTestId('tool-select').click();
  await page.getByTestId('set-add').click();
  await page.keyboard.press('Escape');
  const s0 = await state(page);
  const a = s0.positions[s0.performers[0].id];
  await drag(page, await toPage(page, a), await toPage(page, { x: a.x + 24, y: a.y - 12 }));
  return s0.performers.map((p) => p.label);
}

test('read-only banner sits above the venue and never covers the canvas', async ({ page }) => {
  await twoSets(page);
  await page.getByTestId('set-chip').first().click();
  await page.getByTestId('next-count').click();
  const note = page.getByTestId('info');
  await expect(note).toBeVisible();
  await expect(page.getByTestId('readonly-note')).toBeVisible();
  const nb = (await note.boundingBox())!;
  const cb = (await page.getByTestId('venue-canvas').boundingBox())!;
  expect(nb.y + nb.height).toBeLessThanOrEqual(cb.y + 0.5);
  // it fits the screen and the way back is a real tap target
  const vp = page.viewportSize()!;
  expect(nb.x + nb.width).toBeLessThanOrEqual(vp.width + 0.5);
  const back = (await page.getByTestId('return-to-set').boundingBox())!;
  expect(back.height).toBeGreaterThanOrEqual(44);
  await page.getByTestId('return-to-set').click();
  await expect(page.getByTestId('readonly-note')).toHaveCount(0);
});

test('every switch is a >=44px row with a big control, and the whole row toggles', async ({ page }) => {
  await openProject(page, 'field', 'Switches');
  await addPerformers(page, 4);
  await page.getByTestId('fit').click();
  const audit = async () => {
    const boxes = page.locator('label.check');
    const n = await boxes.count();
    expect(n).toBeGreaterThan(0);
    for (let i = 0; i < n; i++) {
      const l = boxes.nth(i);
      if (!(await l.isVisible())) continue;
      const lb = (await l.boundingBox())!;
      expect(lb.height, `row ${i} height`).toBeGreaterThanOrEqual(44);
      const ib = (await l.locator('input').boundingBox())!;
      expect(ib.width, `switch ${i} width`).toBeGreaterThanOrEqual(44);
      expect(ib.height, `switch ${i} height`).toBeGreaterThanOrEqual(28);
    }
  };
  // transport options
  if (!(await page.getByTestId('tempo').isVisible())) await page.getByTestId('anim-options').click();
  await audit();
  // clicking the text of the row (not the switch) toggles it
  const loop = page.getByTestId('loop');
  const was = await loop.isChecked();
  await page.locator('label.check', { has: loop }).locator('span').click();
  expect(await loop.isChecked()).toBe(!was);
  if (await page.getByTestId('anim-options').isVisible()) await page.getByTestId('anim-options').click();
  // review sheet, templates sheet
  await page.getByTestId('open-review').click();
  await expect(page.getByTestId('review-live')).toBeVisible();
  await audit();
  await page.getByTestId('open-review').click();
  await select(
    page,
    (await state(page)).performers.map((p) => p.id),
  );
  await page.getByTestId('open-templates').click();
  await page.getByTestId('tpl-star').click();
  await expect(page.getByTestId('tpl-avoid')).toBeVisible();
  await audit();
});

test('templates travel inside the .compas file (and can be left out)', async ({ page }, info) => {
  await openProject(page, 'field', 'Con plantillas');
  await addPerformers(page, 8);
  await select(
    page,
    (await state(page)).performers.map((p) => p.id),
  );
  await page.getByTestId('open-templates').click();
  await page.getByTestId('tpl-diamond').click();
  await page.getByTestId('tpl-apply').click();
  await expect(page.getByTestId('tpl-apply')).toBeHidden();
  await select(
    page,
    (await state(page)).performers.map((p) => p.id),
  );
  await page.getByTestId('open-templates').click();
  await page.getByTestId('tpl-save-name').fill('Mi rombo');
  await page.getByTestId('tpl-save').click();
  await expect(page.getByTestId('tpl-custom')).toHaveText('Mi rombo');
  await page.getByTestId('tpl-cancel').click();

  const exportFile = async (withTpl: boolean, name: string) => {
    if (!(await page.getByTestId('view-sheet').isVisible())) await page.getByTestId('open-view').click();
    await page.getByTestId('open-export').click();
    await page.getByTestId('export-tab-file').click();
    await expect(page.getByTestId('export-templates')).toBeChecked(); // on by default
    if (!withTpl) await page.getByTestId('export-templates').uncheck();
    const dl = page.waitForEvent('download');
    await page.getByTestId('export-go').click();
    const file = info.outputPath(name);
    await (await dl).saveAs(file);
    await page.getByTestId('export-close').click();
    return file;
  };
  const withFile = await exportFile(true, 'con.compas');
  const withoutFile = await exportFile(false, 'sin.compas');

  const wipeTemplates = () =>
    page.evaluate(
      () =>
        new Promise<void>((resolve, reject) => {
          const r = indexedDB.open('compas');
          r.onsuccess = () => {
            const tx = r.result.transaction('templates', 'readwrite');
            tx.objectStore('templates').clear();
            tx.oncomplete = () => (r.result.close(), resolve());
            tx.onerror = () => reject(tx.error);
          };
          r.onerror = () => reject(r.error);
        }),
    );
  const customNames = async () => {
    await select(
      page,
      (await state(page)).performers.map((p) => p.id),
    );
    await page.getByTestId('open-templates').click();
    await page.getByTestId('tpl-group-custom').click();
    const names = await page.getByTestId('tpl-custom').allTextContents();
    await page.getByTestId('tpl-cancel').click();
    return names;
  };

  // without the option: the template does not come back
  await wipeTemplates();
  await page.getByTestId('back').click();
  await page.getByTestId('import-file').setInputFiles(withoutFile);
  await page
    .getByTestId('import-copy')
    .click()
    .catch(() => {});
  await page.waitForFunction(() => '__compas' in window);
  expect(await customNames()).toEqual([]);

  // with it: it is merged, and importing again does not duplicate it
  await page.getByTestId('back').click();
  await page.getByTestId('import-file').setInputFiles(withFile);
  await page
    .getByTestId('import-copy')
    .click()
    .catch(() => {});
  await page.waitForFunction(() => '__compas' in window);
  expect(await customNames()).toEqual(['Mi rombo']);
  await page.getByTestId('back').click();
  await page.getByTestId('import-file').setInputFiles(withFile);
  await page
    .getByTestId('import-copy')
    .click()
    .catch(() => {});
  await page.waitForFunction(() => '__compas' in window);
  expect(await customNames()).toEqual(['Mi rombo']);
});

test('share viewer: director language unless the viewer chose one; toggle in the viewer', async ({
  page,
  browser,
}) => {
  await twoSets(page);
  await page.getByTestId('open-view').click();
  await page.getByTestId('open-share').click();
  await expect.poll(() => page.getByTestId('share-link').inputValue()).toContain('#/v/');
  const link = await page.getByTestId('share-link').inputValue();
  const u = test.info().project.use;
  const open = async (stored?: string) => {
    const ctx = await browser.newContext({
      viewport: page.viewportSize() ?? undefined,
      userAgent: u.userAgent,
      isMobile: u.isMobile,
      hasTouch: u.hasTouch,
      deviceScaleFactor: u.deviceScaleFactor,
      baseURL: u.baseURL,
      serviceWorkers: 'block',
      locale: 'en-US', // the browser says English...
    });
    const v = await ctx.newPage();
    if (stored) {
      await v.goto('/compas/app/');
      await v.evaluate((l) => localStorage.setItem('compas.lang', l), stored);
    }
    await v.goto(link);
    await v.reload();
    return { v, ctx };
  };
  // ...but the director's link says Spanish
  const a = await open();
  await expect(a.v.getByTestId('viewer-readonly')).toHaveText('Solo ver');
  await expect(a.v.getByTestId('viewer-lang')).toHaveText('EN');
  expect(await a.v.evaluate(() => localStorage.getItem('compas.lang'))).toBeNull(); // not remembered
  const tb = (await a.v.getByTestId('viewer-lang').boundingBox())!;
  expect(tb.width).toBeGreaterThanOrEqual(44);
  expect(tb.height).toBeGreaterThanOrEqual(44);
  await a.v.getByTestId('viewer-lang').click();
  await expect(a.v.getByTestId('viewer-readonly')).toHaveText('View only');
  expect(await a.v.evaluate(() => localStorage.getItem('compas.lang'))).toBe('en'); // explicit choice sticks
  await a.ctx.close();
  // a viewer who already chose English keeps it
  const b = await open('en');
  await expect(b.v.getByTestId('viewer-readonly')).toHaveText('View only');
  await b.ctx.close();
});

test('3D hint: mouse wording on a mouse, finger wording on a touch screen', async ({ page }, info) => {
  await openProject(page, 'field', 'Hint');
  await addPerformers(page, 4);
  await page.getByTestId('open-3d').click();
  await page.getByTestId('cam-free').click();
  const hint = page.getByTestId('view3d-hint');
  await expect(hint).toBeVisible();
  if (info.project.name === 'mobile') await expect(hint).toContainText('Un dedo gira');
  else await expect(hint).toContainText('Arrastra para girar, rueda para acercar');
});

test('3D "a pie" looks down at the field instead of straight at the stands', async ({ page }) => {
  await openProject(page, 'field', 'A pie');
  await addPerformers(page, 4);
  await page.getByTestId('set-add').click();
  const s = await state(page);
  await moveTo(page, s.performers[0].id, {
    x: s.positions[s.performers[0].id].x,
    y: s.positions[s.performers[0].id].y - 20,
  });
  await page.getByTestId('set-chip').first().click();
  await select(page, [s.performers[0].id]);
  await page.getByTestId('open-3d').click();
  await page.getByTestId('cam-foot').click();
  await expect
    .poll(async () => {
      const c = await page.evaluate(() =>
        (
          window as unknown as {
            __view3d: { camera(): { pos: { y: number }; look: { y: number; x: number; z: number } } };
          }
        ).__view3d.camera(),
      );
      return c.pos.y - c.look.y;
    })
    .toBeGreaterThan(0.8);
});
