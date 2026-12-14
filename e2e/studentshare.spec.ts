import { expect, test, type Browser, type CDPSession, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { strToU8, zipSync } from 'fflate';
import { setup } from './music';

test.setTimeout(120_000);

/** A .compas (zip) of a big drill, built here so the test does not click 200 performers in. */
function bigCompas(n = 200, nSets = 20): Buffer {
  const sections = [
    { id: 'tp', name: 'Trompetas', prefix: 'T', color: '#d1495b' },
    { id: 'pc', name: 'Percusión', prefix: 'P', color: '#2f7fc1' },
  ];
  const names = ['Ana', 'Luis', 'Marta', 'Pedro', 'Sofía', 'Juan'];
  const performers = Array.from({ length: n }, (_, i) => ({
    id: `p${i}`,
    label: `${i % 2 ? 'P' : 'T'}${Math.floor(i / 2) + 1}`,
    section: i % 2 ? 'pc' : 'tp',
    instrument: i % 2 ? 'drum' : 'trumpet',
    color: i % 2 ? '#2f7fc1' : '#d1495b',
    ...(i < 12 ? { name: names[i % names.length] } : {}),
  }));
  let seed = 11;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const sets = Array.from({ length: nSets }, (_, s) => ({
    id: `s${s}`,
    name: `Set ${s + 1}`,
    counts: s === 0 ? 16 : 8 + ((s * 5) % 20),
    hold: s % 4 === 3 ? 4 : 0,
    positions: Object.fromEntries(
      performers.map((pf, i) => [
        pf.id,
        {
          x: Math.round((20 + (i % 20) * 4 + s * 3 + rnd() * 0.9) * 100) / 100,
          y: Math.round((10 + Math.floor(i / 20) * 4 + (s % 2) * 3 + rnd() * 0.9) * 100) / 100,
          ...(s > 0 && i % 17 === 0 ? { path: 'curve', ctrl: { x: 60 + i / 3, y: 30 } } : {}),
        },
      ]),
    ),
  }));
  const project = {
    schemaVersion: 4,
    id: 'big-show-1',
    name: 'Desfile grande',
    createdAt: 1,
    updatedAt: 1,
    venue: { type: 'field', variant: 'football' },
    sections,
    performers,
    sets,
    music: {
      offset: 0,
      countUnit: 1,
      segments: [
        { startMeasure: 1, bpm: 108, beatsPerMeasure: 4 },
        { startMeasure: 9, bpm: 120, beatsPerMeasure: 4 },
      ],
    },
    settings: { showGrid: true, snap: 'step', showGhost: true, showPaths: true, tempo: 108, easing: 'none' },
  };
  return Buffer.from(
    zipSync({ 'project.json': strToU8(JSON.stringify({ format: 'compas', version: 4, project })) }),
  );
}

async function freshContext(browser: Browser, page: Page, sw: 'block' | 'allow' = 'block') {
  const u = test.info().project.use;
  return browser.newContext({
    viewport: page.viewportSize() ?? undefined,
    userAgent: u.userAgent,
    isMobile: u.isMobile,
    hasTouch: u.hasTouch,
    deviceScaleFactor: u.deviceScaleFactor,
    baseURL: u.baseURL,
    serviceWorkers: sw,
  });
}
const isMobile = () => test.info().project.name === 'mobile';

/** A real touch tap (CDP), as a finger does on the phone. */
async function tap(page: Page, testId: string) {
  const box = await page.getByTestId(testId).boundingBox();
  expect(box).not.toBeNull();
  const cdp: CDPSession = await page.context().newCDPSession(page);
  const pt = { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2, id: 1 };
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [pt] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}
const click = (page: Page, testId: string) =>
  isMobile() ? tap(page, testId) : page.getByTestId(testId).click();

async function home(page: Page) {
  await page.goto('/compas/app/');
  await page.evaluate(() => localStorage.setItem('compas.lang', 'es'));
  await page.reload();
}
const sheetRows = (page: Page) => page.getByTestId('sheet-row').allInnerTexts();

test.describe('big show: per-performer links and fallback', () => {
  test('dialog leads with the fallback; each link opens on its performer with the exact sheet', async ({
    page,
    browser,
  }) => {
    await home(page);
    await page
      .context()
      .grantPermissions(['clipboard-read', 'clipboard-write'])
      .catch(() => {});
    await page.getByTestId('import-file').setInputFiles({
      name: 'big.compas',
      mimeType: 'application/zip',
      buffer: bigCompas(),
    });
    await expect(page.getByTestId('venue-canvas')).toBeVisible();
    await page.getByTestId('open-view').click();
    await page.getByTestId('open-share').click();
    await expect(page.getByTestId('share-dialog')).toBeVisible();

    // the full link is over the limit: the dialog leads with per-person links and the file
    await expect(page.getByTestId('share-fallback')).toBeVisible();
    await expect(page.getByTestId('share-tab-each')).toHaveAttribute('aria-selected', 'true');
    const tabs = await page.getByTestId('share-dialog').getByRole('tab').allInnerTexts();
    expect(tabs.map((x) => x.trim())).toEqual(['Por integrante', 'Archivo (.compas)', 'Link completo']);
    await expect(page.getByTestId('share-each-row')).toHaveCount(200, { timeout: 60_000 });
    await expect(page.getByTestId('share-each-row').first()).toContainText('T1 · Ana');
    await page.screenshot({ path: test.info().outputPath('share-each.png') });

    // the full link is still there, with its warning
    await page.getByTestId('share-tab-link').click();
    await expect(page.getByTestId('share-long')).toBeVisible();
    expect((await page.getByTestId('share-link').inputValue()).length).toBeGreaterThan(4000);
    await page.getByTestId('share-tab-each').click();

    // "Copiar todos": one line per person, "T1 · Ana: <link>"
    await page.getByTestId('share-copy-all').click();
    await expect(page.getByTestId('share-all-copied')).toBeVisible();
    const text = await page.evaluate(() => navigator.clipboard.readText());
    const lines = text.split(/\r?\n/);
    expect(lines).toHaveLength(200);
    expect(lines[0]).toMatch(/^T1 · Ana: https?:\/\/\S+#\/v\/[A-Za-z0-9_-]+$/);
    expect(lines[1]).toMatch(/^P1 · Luis: /);
    expect(lines[40]).toMatch(/^T21: /);
    const lens = lines.map((l) => l.split(': ')[1].length);
    console.log(`per-person link sizes (200x20): max ${Math.max(...lens)}, min ${Math.min(...lens)}`);
    expect(Math.max(...lens)).toBeLessThanOrEqual(800);

    // one row copies just that link
    await page.getByTestId('share-each-copy').nth(5).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(lines[5].split(': ')[1]);

    // director's sheet of performer 8 (P5)
    const idx = 8;
    const link = lines[idx].split(': ')[1];
    await page.keyboard.press('Escape');
    await page.evaluate((i) => {
      const id = location.hash.split('/')[2];
      location.hash = `#/p/${id}/sheet/p${i}`;
    }, idx);
    await expect(page.getByTestId('sheet-label')).toHaveText('T5 · Marta');
    const want = await sheetRows(page);
    expect(want).toHaveLength(20);

    // a fresh browser: opens on that performer, without asking, with the same rows
    const ctx = await freshContext(browser, page);
    const v = await ctx.newPage();
    await v.goto(link);
    await expect(v.getByTestId('viewer-me')).toContainText('T5 · Marta');
    await expect(v.getByTestId('viewer-who-dialog')).toHaveCount(0);
    await expect(v.getByTestId('viewer-simplified')).toContainText(/de 200/);
    await click(v, 'viewer-sheet');
    await expect(v.getByTestId('sheet-row')).toHaveCount(20);
    expect(await sheetRows(v)).toEqual(want);
    await v.screenshot({ path: test.info().outputPath('viewer-sheet.png') });
    await v.getByTestId('sheet-back').click();
    // the show plays; the others are fewer than the band
    const st = await v.evaluate(() =>
      (
        window as unknown as { __compas: { state(): { performers: unknown[]; sets: number } } }
      ).__compas.state(),
    );
    expect(st.sets).toBe(20);
    expect(st.performers.length).toBeGreaterThan(5);
    expect(st.performers.length).toBeLessThan(200);
    await click(v, 'viewer-who');
    await expect(v.getByTestId('viewer-who-select').locator('option')).toHaveCount(st.performers.length);
    await v.screenshot({ path: test.info().outputPath('viewer.png') });
    await ctx.close();
  });
});

test.describe('.compas for students', () => {
  test('export "Para alumnos", open in a fresh browser: viewer, audio in sync, kept in Shows recibidos', async ({
    page,
    browser,
  }, info) => {
    await setup(page, 24);
    await page.getByTestId('open-view').click();
    await page.getByTestId('open-export').click();
    await page.getByTestId('export-tab-file').click();
    await page.getByTestId('export-students').check();
    await expect(page.getByTestId('export-students-help')).toBeVisible();
    const dl = page.waitForEvent('download');
    await page.getByTestId('export-go').click();
    const file = info.outputPath('alumnos.compas');
    await (await dl).saveAs(file);
    const bytes = readFileSync(file);
    expect(bytes.length).toBeGreaterThan(20_000); // the click track is inside

    const ctx = await freshContext(browser, page);
    const v = await ctx.newPage();
    await home(v);
    await expect(v.getByTestId('open-file-btn')).toBeVisible();
    await v.screenshot({ path: info.outputPath('home-open.png') });
    await v.getByTestId('open-file').setInputFiles({
      name: 'alumnos.compas',
      mimeType: 'application/octet-stream',
      buffer: bytes,
    });
    await expect(v.getByTestId('viewer')).toBeVisible();
    expect(v.url()).toContain('#/s/');
    await expect(v.getByTestId('viewer-who-dialog')).toBeVisible();
    await v.getByTestId('viewer-who-select').selectOption({ index: 1 });
    await click(v, 'viewer-who-ok');
    await expect(v.getByTestId('viewer-me')).toBeVisible();
    await expect.poll(() => v.evaluate(() => (window as never as W).__compas.audio().loaded)).toBe(true);
    await expect(v.getByTestId('viewer-music-note')).toContainText(/Música cargada/);
    await v.screenshot({ path: info.outputPath('viewer-file.png') });

    // play: the audio runs and stays on the animation clock
    await v.keyboard.press('Space');
    await v.waitForTimeout(1800);
    const a = await v.evaluate(() => (window as never as W).__compas.audio());
    expect(a.paused).toBe(false);
    expect(a.currentTime).toBeGreaterThan(1);
    expect(Math.abs(a.currentTime - a.animSec)).toBeLessThan(0.4);
    await v.keyboard.press('Space');

    // it is kept: back home, reload, open again (no file), who-am-I remembered, audio back
    await v.getByTestId('viewer-back').click();
    await v.reload();
    await expect(v.getByTestId('received-item')).toHaveCount(1);
    await expect(v.getByTestId('received-item')).toContainText('con música');
    await v.screenshot({ path: info.outputPath('home-received.png') });
    await v.getByTestId('received-open').click();
    await expect(v.getByTestId('viewer-me')).toBeVisible();
    await expect(v.getByTestId('viewer-who-dialog')).toHaveCount(0);
    await expect.poll(() => v.evaluate(() => (window as never as W).__compas.audio().loaded)).toBe(true);
    // the editable list is untouched
    await v.getByTestId('viewer-back').click();
    await expect(v.getByTestId('empty')).toBeVisible();

    // remove: asks once more, then the record and the audio file are gone
    const files = () =>
      v.evaluate(async () => {
        const dir = await (
          await navigator.storage.getDirectory()
        ).getDirectoryHandle('compas-files', {
          create: true,
        });
        const names: string[] = [];
        for await (const k of (dir as unknown as { keys(): AsyncIterable<string> }).keys()) names.push(k);
        return names;
      });
    expect((await files()).some((n) => n.startsWith('show-'))).toBe(true);
    await click(v, 'received-remove');
    await expect(v.getByTestId('received-remove')).toContainText('¿Quitar?');
    await click(v, 'received-remove');
    await expect(v.getByTestId('received-item')).toHaveCount(0);
    expect((await files()).some((n) => n.startsWith('show-'))).toBe(false);
    await ctx.close();
  });

  test('a plain .compas opened with "Abrir archivo" works too; a broken one shows an error', async ({
    page,
  }) => {
    await home(page);
    await page.getByTestId('open-file').setInputFiles({
      name: 'big.compas',
      mimeType: 'application/zip',
      buffer: bigCompas(30, 5),
    });
    await expect(page.getByTestId('viewer-title')).toHaveText('Desfile grande');
    await page.getByTestId('viewer-who-skip').click();
    await page.getByTestId('viewer-back').click();
    await page.getByTestId('open-file').setInputFiles({
      name: 'x.compas',
      mimeType: 'application/zip',
      buffer: Buffer.from('not a zip'),
    });
    await expect(page.getByTestId('import-error')).toBeVisible();
  });

  test('dropping a file asks: viewer or import; a file for students leads with the viewer', async ({
    page,
  }, info) => {
    test.skip(isMobile(), 'drag and drop is a desktop thing');
    await home(page);
    await page.getByTestId('import-file').setInputFiles({
      name: 'big.compas',
      mimeType: 'application/zip',
      buffer: bigCompas(40, 6),
    });
    await expect(page.getByTestId('venue-canvas')).toBeVisible();
    // the share dialog's file tab builds the "for students" file
    await page.getByTestId('open-view').click();
    await page.getByTestId('open-share').click();
    await page.getByTestId('share-tab-file').click();
    const dl = page.waitForEvent('download');
    await page.getByTestId('share-file-download').click();
    const file = info.outputPath('share-file.compas');
    await (await dl).saveAs(file);
    await expect(page.getByTestId('share-file-done')).toBeVisible();
    await page.keyboard.press('Escape');
    await page.getByTestId('back').click();
    const b64 = readFileSync(file).toString('base64');
    const drop = (name: string) =>
      page.evaluate(
        async ([data, n]) => {
          const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
          const dt = new DataTransfer();
          dt.items.add(new File([bytes], n));
          window.dispatchEvent(
            new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true }),
          );
          window.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
        },
        [b64, name],
      );
    await drop('alumnos.compas');
    await expect(page.getByTestId('import-choose')).toBeVisible();
    await expect(page.getByTestId('import-view')).toHaveClass(/primary/);
    await expect(page.getByTestId('import-edit')).not.toHaveClass(/primary/);
    // the three buttons sit on one row (they used to wrap onto two lines)
    const tops = await Promise.all(
      ['import-cancel', 'import-edit', 'import-view'].map(
        async (id) => (await page.getByTestId(id).boundingBox())!.y,
      ),
    );
    expect(Math.max(...tops) - Math.min(...tops)).toBeLessThan(4);
    await page.screenshot({ path: info.outputPath('drop-choose.png') });
    await page.getByTestId('import-view').click();
    await expect(page.getByTestId('viewer')).toBeVisible();
    await page.getByTestId('viewer-who-skip').click();
    await page.getByTestId('viewer-back').click();
    // and the other choice imports it to edit (same id as the stored project: asks replace or copy)
    await drop('alumnos.compas');
    await page.getByTestId('import-edit').click();
    await expect(page.getByTestId('import-conflict')).toBeVisible();
    await page.getByTestId('import-copy').click();
    await expect(page.getByTestId('venue-canvas')).toBeVisible();
  });
});

type W = {
  __compas: {
    audio(): { loaded: boolean; paused: boolean; currentTime: number; animSec: number; time: number };
  };
};

test.describe('share target (Android share sheet)', () => {
  test.use({ serviceWorkers: 'allow' });

  test('manifest registers the share_target', async ({ request }) => {
    const m = await (await request.get('/compas/app/manifest.webmanifest')).json();
    expect(m.share_target).toMatchObject({
      action: '/compas/app/share-target',
      method: 'POST',
      enctype: 'multipart/form-data',
    });
    expect(m.share_target.params.files[0].accept).toEqual(
      expect.arrayContaining(['.compas', 'application/x-compas+zip']),
    );
    expect(m.file_handlers).toBeDefined();
  });

  test('a POST to the share target goes through the service worker and opens the viewer', async ({
    page,
  }, info) => {
    await home(page);
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload();
    await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
    const b64 = bigCompas(24, 5).toString('base64');
    // what the OS does: a multipart POST navigation to the manifest's action
    await page.evaluate((data) => {
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      const input = document.createElement('input');
      input.type = 'file';
      input.name = 'file';
      const dt = new DataTransfer();
      dt.items.add(new File([bytes], 'compartido.compas', { type: 'application/x-compas+zip' }));
      input.files = dt.files;
      const form = document.createElement('form');
      form.method = 'POST';
      form.enctype = 'multipart/form-data';
      form.action = '/compas/app/share-target';
      form.append(input);
      document.body.append(form);
      form.submit();
    }, b64);
    await expect(page.getByTestId('viewer-title')).toHaveText('Desfile grande', { timeout: 20_000 });
    expect(page.url()).toContain('#/s/');
    await page.getByTestId('viewer-who-skip').click();
    await page.screenshot({ path: info.outputPath('share-target-viewer.png') });
    // the cache was emptied: reloading Home does not open it again
    await page.getByTestId('viewer-back').click();
    await expect(page.getByTestId('received-item')).toHaveCount(1);
    const left = await page.evaluate(
      async () => (await (await caches.open('compas-share-target')).keys()).length,
    );
    expect(left).toBe(0);
  });
});
