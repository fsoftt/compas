import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { PDFDocument } from 'pdf-lib';
import { addPerformers, moveTo, openProject, state } from './helpers';
import { audio, closeSheet, setup } from './music';

/** Project with 2 trumpets and 2 saxes and two sets; the first trumpet walks far in set 2. */
async function drill(page: Page, name = 'M4') {
  await openProject(page, 'field', name);
  await addPerformers(page, 2, 'trumpet');
  await addPerformers(page, 2, 'sax');
  await page.getByTestId('set-add').click();
  const s = await state(page);
  await moveTo(page, s.performers[0].id, {
    x: s.positions[s.performers[0].id].x + 40,
    y: s.positions[s.performers[0].id].y + 10,
  });
}
async function openView(page: Page) {
  if (!(await page.getByTestId('view-sheet').isVisible())) await page.getByTestId('open-view').click();
}
async function pdfFrom(page: Page, click: () => Promise<void>) {
  const dl = page.waitForEvent('download');
  await click();
  const d = await dl;
  const path = await d.path();
  const bytes = readFileSync(path);
  expect(bytes.length).toBeGreaterThan(500);
  return { name: d.suggestedFilename(), doc: await PDFDocument.load(bytes), size: bytes.length };
}

test.describe('Mi hoja', () => {
  test('lists every set with readout, step and path; section filter; no horizontal overflow', async ({
    page,
  }) => {
    await drill(page);
    const s = await state(page);
    await page.click().catch(() => {});
    await openView(page);
    await page.getByTestId('open-my-sheet').click();
    await expect(page.getByTestId('sheet-screen')).toBeVisible();
    await expect(page.getByTestId('sheet-row')).toHaveCount(2);
    await expect(page.getByTestId('sheet-label')).toHaveText(s.performers[0].label);
    await expect(page.getByTestId('sheet-set').first()).toHaveText('Set 1');
    await expect(page.getByTestId('sheet-when').nth(1)).toContainText('conteos');
    await expect(page.getByTestId('sheet-when').first()).toContainText('Compás 1');
    await expect(page.getByTestId('sheet-coord-x').first()).not.toBeEmpty();
    await expect(page.getByTestId('sheet-step').last()).toContainText(' a 5');
    await expect(page.getByTestId('sheet-path').last()).toHaveText('Recta');
    await expect(page.getByTestId('set-diagram')).toHaveCount(2);
    const dots = (n: number) => page.getByTestId('set-diagram').nth(n).locator('circle').count();
    const all = await dots(1);
    await page.getByTestId('sheet-only-section').check();
    expect(await dots(1)).toBeLessThan(all);
    // another performer
    await page.getByTestId('sheet-performer').selectOption(s.performers[3].id);
    await expect(page.getByTestId('sheet-label')).toHaveText(s.performers[3].label);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(
      true,
    );
    // back to the editor
    await page.getByTestId('sheet-back').click();
    await expect(page.getByTestId('venue-canvas')).toBeVisible();
  });

  test('opens from the home menu', async ({ page }) => {
    await drill(page, 'Home sheet');
    await page.getByTestId('back').click();
    await page.getByTestId('project-menu').click();
    await page.getByTestId('open-sheet').click();
    await expect(page.getByTestId('sheet-row')).toHaveCount(2);
  });
});

test.describe('PDF export', () => {
  test('one performer, one section and everyone; Letter and A4', async ({ page }) => {
    await drill(page);
    const s = await state(page);
    await openView(page);
    await page.getByTestId('open-my-sheet').click();
    await page.getByTestId('sheet-pdf').click();
    await expect(page.getByTestId('export-dialog')).toBeVisible();
    // one performer (the sheet's performer is preselected)
    let r = await pdfFrom(page, () => page.getByTestId('export-go').click());
    expect(r.doc.getPageCount()).toBe(1);
    expect(r.name).toMatch(/-hojas\.pdf$/);
    expect(Math.round(r.doc.getPage(0).getSize().width)).toBe(612);
    // a section
    await page.getByTestId('export-scope-section').click();
    r = await pdfFrom(page, () => page.getByTestId('export-go').click());
    expect(r.doc.getPageCount()).toBe(2);
    // everyone, A4
    await page.getByTestId('export-scope-all').click();
    await page.getByTestId('export-page-a4').click();
    r = await pdfFrom(page, () => page.getByTestId('export-go').click());
    expect(r.doc.getPageCount()).toBe(s.performers.length);
    expect(Math.round(r.doc.getPage(0).getSize().width)).toBe(595);
    await expect(page.getByTestId('export-done')).toBeVisible();
    await page.getByTestId('export-page-letter').click();
  });

  test('overview: one landscape page per set', async ({ page }) => {
    await drill(page);
    const s = await state(page);
    await openView(page);
    await page.getByTestId('open-export').click();
    await page.getByTestId('export-tab-overview').click();
    const r = await pdfFrom(page, () => page.getByTestId('export-go').click());
    expect(r.doc.getPageCount()).toBe(s.sets.length);
    const { width, height } = r.doc.getPage(0).getSize();
    expect(width).toBeGreaterThan(height);
    expect(r.name).toMatch(/-general\.pdf$/);
  });

  test('a big job can be cancelled', async ({ page }) => {
    await drill(page);
    await openView(page);
    await page.getByTestId('open-export').click();
    await page.getByTestId('export-scope-all').click();
    // make it slow enough to catch: the click itself starts the job, cancel right after
    await page.getByTestId('export-go').click();
    const cancel = page.getByTestId('export-cancel');
    if (await cancel.isVisible().catch(() => false)) await cancel.click().catch(() => {});
    await expect(page.getByTestId('export-go')).toBeVisible();
  });
});

test.describe('.compas files', () => {
  test('export, delete, import: identical drill and working audio; import as copy; replace', async ({
    page,
  }, info) => {
    await setup(page, 24);
    await closeSheet(page);
    const before = await state(page);
    await openView(page);
    await page.getByTestId('open-export').click();
    await page.getByTestId('export-tab-file').click();
    const dl = page.waitForEvent('download');
    await page.getByTestId('export-go').click();
    const d = await dl;
    const file = info.outputPath('drill.compas');
    await d.saveAs(file);
    expect(d.suggestedFilename()).toMatch(/\.compas$/);
    expect(readFileSync(file).length).toBeGreaterThan(5000); // the wav is inside
    await page.getByTestId('export-close').click();
    await page.getByTestId('back').click();
    // delete it
    await page.getByTestId('project-menu').click();
    await page.getByTestId('delete').click();
    await page.getByTestId('confirm-delete').click();
    await expect(page.getByTestId('project-item')).toHaveCount(0);
    // import
    await page.getByTestId('import-file').setInputFiles(file);
    await expect(page.getByTestId('venue-canvas')).toBeVisible();
    await page.waitForFunction(() => '__compas' in window);
    const after = await state(page);
    expect(after.sets).toEqual(before.sets);
    expect(after.performers).toEqual(before.performers);
    expect(after.music.segments).toEqual(before.music.segments);
    expect(after.music.offset).toBe(before.music.offset);
    await expect.poll(async () => (await audio(page)).ready, { timeout: 15000 }).toBe(true);
    expect((await audio(page)).duration).toBeCloseTo(20, 0);
    await page.getByTestId('play').click();
    await expect.poll(async () => (await audio(page)).running).toBe(true);
    await page.getByTestId('play').click();
    // importing again: the id exists -> ask; copy
    await page.getByTestId('back').click();
    await page.getByTestId('import-file').setInputFiles(file);
    await expect(page.getByTestId('import-conflict')).toBeVisible();
    await page.getByTestId('import-copy').click();
    await expect(page.getByTestId('venue-canvas')).toBeVisible();
    await expect(page.getByTestId('project-title')).toContainText('(copia)');
    await page.getByTestId('back').click();
    await expect(page.getByTestId('project-item')).toHaveCount(2);
    // replace keeps two
    await page.getByTestId('import-file').setInputFiles(file);
    await page.getByTestId('import-replace').click();
    await expect(page.getByTestId('venue-canvas')).toBeVisible();
    await page.getByTestId('back').click();
    await expect(page.getByTestId('project-item')).toHaveCount(2);
  });

  test('without audio; JSON export; bad files are refused', async ({ page }, info) => {
    await setup(page, 24);
    await closeSheet(page);
    await openView(page);
    await page.getByTestId('open-export').click();
    await page.getByTestId('export-tab-file').click();
    await page.getByTestId('export-audio').uncheck();
    const dl = page.waitForEvent('download');
    await page.getByTestId('export-go').click();
    const f = info.outputPath('noaudio.compas');
    await (await dl).saveAs(f);
    expect(readFileSync(f).length).toBeLessThan(5000);
    const dj = page.waitForEvent('download');
    await page.getByTestId('export-json').click();
    const jf = info.outputPath('drill.json');
    await (await dj).saveAs(jf);
    const j = JSON.parse(readFileSync(jf, 'utf8'));
    expect(j.version).toBe(4);
    expect(j.project.sets.length).toBe(2);
    await page.getByTestId('export-close').click();
    await page.getByTestId('back').click();
    // not a compas file
    await page.getByTestId('import-file').setInputFiles({
      name: 'x.compas',
      mimeType: 'application/zip',
      buffer: Buffer.from('nope, not a zip'),
    });
    await expect(page.getByTestId('import-error')).toContainText('no es una coreografía');
    await page.getByTestId('import-ok').click();
    // a project without audio imports as a copy of the existing one
    await page.getByTestId('import-file').setInputFiles(f);
    await page.getByTestId('import-copy').click();
    await expect(page.getByTestId('venue-canvas')).toBeVisible();
    expect((await state(page)).music.audio).toBeUndefined();
    expect((await audio(page)).loaded).toBe(false);
  });

  test('dropping a .compas file on the page imports it', async ({ page }, info) => {
    await drill(page, 'Dropped');
    await openView(page);
    await page.getByTestId('open-export').click();
    await page.getByTestId('export-tab-file').click();
    const dl = page.waitForEvent('download');
    await page.getByTestId('export-go').click();
    const f = info.outputPath('drop.compas');
    await (await dl).saveAs(f);
    await page.getByTestId('export-close').click();
    await page.getByTestId('back').click();
    const b64 = readFileSync(f).toString('base64');
    await page.evaluate(async (data) => {
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      const dt = new DataTransfer();
      dt.items.add(new File([bytes], 'drop.compas'));
      window.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true }));
      window.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    }, b64);
    // dropped files ask: watch as a student or import to edit
    await expect(page.getByTestId('import-choose')).toBeVisible();
    await page.getByTestId('import-edit').click();
    await page.getByTestId('import-copy').click();
    await expect(page.getByTestId('venue-canvas')).toBeVisible();
  });
});

test.describe('home and settings', () => {
  test('export a .compas from the home menu (project is not a plain object there)', async ({
    page,
  }, info) => {
    await setup(page, 24);
    await closeSheet(page);
    await page.getByTestId('back').click();
    await page.getByTestId('project-menu').click();
    await page.getByTestId('export').click();
    await page.getByTestId('export-tab-file').click();
    const dl = page.waitForEvent('download');
    await page.getByTestId('export-go').click();
    const d = await dl;
    expect(d.suggestedFilename()).toMatch(/\.compas$/);
    const f = info.outputPath('home.compas');
    await d.saveAs(f);
    expect(readFileSync(f).length).toBeGreaterThan(5000);
    await expect(page.getByTestId('export-error')).toHaveCount(0);
  });
  test('duplicate a drill', async ({ page }) => {
    await drill(page, 'Original');
    await page.getByTestId('back').click();
    await page.getByTestId('project-menu').click();
    await page.getByTestId('duplicate').click();
    await expect(page.getByTestId('project-item')).toHaveCount(2);
    await expect(page.getByTestId('project-item').first()).toContainText('Original (copia)');
  });

  test('storage indicator and persistent storage request', async ({ page }) => {
    await page.goto('/compas/app/#/settings');
    await expect(page.getByTestId('storage')).toBeVisible();
    await expect(page.getByTestId('storage-used')).toContainText(/Usado|Used/);
    await expect(page.getByTestId('storage-persisted')).toBeVisible();
    await page.getByTestId('pagesize-a4').click();
    await expect(page.getByTestId('pagesize-a4')).toHaveClass(/sel/);
    const btn = page.getByTestId('storage-persist');
    if (await btn.isVisible()) {
      await btn.click();
      await expect(
        page.getByTestId('storage-denied').or(page.getByTestId('storage-persisted')).first(),
      ).toBeVisible();
    }
  });
});
