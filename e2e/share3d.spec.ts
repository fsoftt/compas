import { expect, test, type Browser, type CDPSession, type Page } from '@playwright/test';
import { addPerformers, moveTo, openProject, state } from './helpers';
import { WAV, setup } from './music';

// WebGL in headless Chromium goes through SwiftShader (software); the fps numbers below are rough.
test.use({
  launchOptions: {
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  },
});
test.setTimeout(90_000);

type V3 = {
  mode(): string;
  camera(): {
    mode: string;
    pos: { x: number; y: number; z: number };
    look: { x: number; y: number; z: number };
    orbit: { radius: number; theta: number; phi: number; target: { x: number; y: number; z: number } };
  };
  stats(): { geometries: number; textures: number; calls: number; triangles: number };
  lod(): { hi: number; lo: number };
  fps(): number;
  frames(): number;
  reduced: boolean;
};
type W = { __view3d?: V3; __view3dHistory?: { event: string; geometries: number; textures: number }[] };
const v3 = (page: Page) => page.evaluate(() => (window as unknown as W).__view3d!.camera());
const hist = (page: Page) => page.evaluate(() => (window as unknown as W).__view3dHistory ?? []);

/** A show with a few performers and a second set where the first one walks far away. */
async function makeShow(page: Page, n = 6, type: 'field' | 'street' | 'stage' = 'field') {
  await openProject(page, type, 'Show compartido');
  await addPerformers(page, n);
  await page.getByTestId('set-add').click();
  const s = await state(page);
  const id = s.performers[0].id;
  const p = s.positions[id];
  await moveTo(page, id, { x: p.x + 14, y: p.y + 6 });
  await page.getByTestId('set-chip').first().click();
  return s.performers.map((x) => x.label);
}

async function shareLink(page: Page, opts: { performerIndex?: number } = {}): Promise<string> {
  await page.getByTestId('open-view').click();
  await page.getByTestId('open-share').click();
  await expect(page.getByTestId('share-dialog')).toBeVisible();
  if (opts.performerIndex !== undefined)
    await page.getByTestId('share-target').selectOption({ index: opts.performerIndex + 1 });
  await expect.poll(() => page.getByTestId('share-link').inputValue()).toContain('#/v/');
  return page.getByTestId('share-link').inputValue();
}

async function freshContext(browser: Browser, page: Page) {
  const u = test.info().project.use;
  return browser.newContext({
    viewport: page.viewportSize() ?? undefined,
    userAgent: u.userAgent,
    isMobile: u.isMobile,
    hasTouch: u.hasTouch,
    deviceScaleFactor: u.deviceScaleFactor,
    baseURL: u.baseURL,
    serviceWorkers: 'block',
  });
}

test.describe('share by link', () => {
  test('editor -> link -> fresh browser plays, picks a performer, saves a copy', async ({
    page,
    browser,
  }) => {
    const labels = await makeShow(page);
    await page
      .context()
      .grantPermissions(['clipboard-read', 'clipboard-write'])
      .catch(() => {});
    const link = await shareLink(page);
    expect(link).toMatch(/#\/v\/[A-Za-z0-9_-]+$/);
    await expect(page.getByTestId('share-length')).toContainText(String(link.length));
    await expect(page.getByTestId('share-long')).toHaveCount(0);
    // a short link can be shown as a QR code
    await page.getByTestId('share-qr-btn').click();
    await expect(page.getByTestId('share-qr')).toBeVisible();
    // names off: the link is a different one and the labels are not in it
    await page.getByTestId('share-names').uncheck();
    await expect.poll(() => page.getByTestId('share-link').inputValue()).not.toBe(link);
    await page.getByTestId('share-names').check();
    await expect.poll(() => page.getByTestId('share-link').inputValue()).toBe(link);
    await page.getByTestId('share-copy').click();
    await expect(page.getByTestId('share-copied')).toBeVisible();
    await page.getByTestId('share-close').click();

    // someone else opens it
    const ctx = await freshContext(browser, page);
    const v = await ctx.newPage();
    await v.goto(link);
    await expect(page.getByTestId('share-dialog')).toHaveCount(0);
    await expect(v.getByTestId('viewer')).toBeVisible();
    await expect(v.getByTestId('viewer-title')).toHaveText('Show compartido');
    await expect(v.getByTestId('viewer-readonly')).toBeVisible();
    // who are you?
    await expect(v.getByTestId('viewer-who-dialog')).toBeVisible();
    await v.getByTestId('viewer-who-select').selectOption({ label: labels[0] });
    await v.getByTestId('viewer-who-ok').click();
    await expect(v.getByTestId('viewer-me')).toContainText(labels[0]);
    // playback
    await v.waitForFunction(() => '__compas' in window);
    type H = { state(): { time: number; total: number; animPositions: Record<string, { x: number }> } };
    const st = () => v.evaluate(() => (window as unknown as { __compas: H }).__compas.state());
    const first = await st();
    expect(first.total).toBeGreaterThan(0);
    await v.getByTestId('play').click();
    await expect.poll(async () => (await st()).time, { timeout: 8000 }).toBeGreaterThan(first.time + 2);
    await v.getByTestId('play').click();
    await v.evaluate(() => (window as unknown as { __compas: { seek(t: number): void } }).__compas.seek(1e6));
    const end = await st();
    const ids = Object.keys(end.animPositions);
    const startPos = (await v.evaluate(() => {
      (window as unknown as { __compas: { seek(t: number): void } }).__compas.seek(0);
      return (window as unknown as { __compas: H }).__compas.state().animPositions;
    })) as Record<string, { x: number }>;
    expect(end.animPositions[ids[0]].x).toBeGreaterThan(startPos[ids[0]].x + 10);
    // my sheet
    await v.getByTestId('viewer-sheet').click();
    await expect(v.getByTestId('sheet-screen')).toBeVisible();
    await expect(v.getByTestId('sheet-label')).toHaveText(labels[0]);
    await expect(v.getByTestId('sheet-row').first()).toBeVisible();
    await v.getByTestId('sheet-back').click();
    await expect(v.getByTestId('viewer')).toBeVisible();
    // remembered for next time
    await v.reload();
    await expect(v.getByTestId('viewer-me')).toContainText(labels[0]);
    await expect(v.getByTestId('viewer-who-dialog')).toHaveCount(0);
    // nothing about the shared show was stored by just watching
    await v.goto('/compas/app/#/');
    await expect(v.getByTestId('empty')).toBeVisible();
    await v.goBack();
    await expect(v.getByTestId('viewer')).toBeVisible();
    // save a copy
    await v.getByTestId('viewer-save').click();
    await expect(v.getByTestId('project-title')).toHaveText('Show compartido');
    await v.getByTestId('back').click();
    await expect(v.getByTestId('project-item')).toHaveCount(1);
    await ctx.close();
  });

  test('per-performer link opens on that performer; hostile links fail safely', async ({ page, browser }) => {
    const labels = await makeShow(page, 4);
    const link = await shareLink(page, { performerIndex: 2 });
    expect(link).toMatch(/\?p=p2$/);
    const ctx = await freshContext(browser, page);
    const v = await ctx.newPage();
    await v.goto(link);
    await expect(v.getByTestId('viewer-me')).toContainText(labels[2]);
    await expect(v.getByTestId('viewer-who-dialog')).toHaveCount(0);
    // garbage, a bomb-ish payload and script text in the fragment: an error page, no hang, no alert
    const dialogs: string[] = [];
    v.on('dialog', (d) => {
      dialogs.push(d.message());
      void d.dismiss();
    });
    for (const bad of ['!!!notbase64', 'A'.repeat(300), '<img src=x onerror=alert(1)>', 'eJwDAAAAAAE']) {
      await v.goto('about:blank');
      await v.goto(`/compas/app/#/v/${bad}`);
      await expect(v.getByTestId('viewer-error')).toBeVisible();
    }
    expect(dialogs).toEqual([]);
    await ctx.close();
  });

  test('works offline after the first load', async ({ browser, page }) => {
    const u = test.info().project.use;
    const ctx = await browser.newContext({
      viewport: page.viewportSize() ?? undefined,
      userAgent: u.userAgent,
      isMobile: u.isMobile,
      hasTouch: u.hasTouch,
      deviceScaleFactor: u.deviceScaleFactor,
      baseURL: u.baseURL,
      serviceWorkers: 'allow',
    });
    const p = await ctx.newPage();
    await p.goto('/compas/app/');
    await p.evaluate(() => localStorage.setItem('compas.lang', 'es'));
    // the service worker takes control and caches the app
    await p.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await p.reload();
    await expect.poll(() => p.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
    await p.waitForTimeout(1500); // precache finishes in the background
    const labels = await makeShow(p, 4);
    const link = await shareLink(p);
    await ctx.setOffline(true);
    await p.goto('about:blank');
    await p.goto(link);
    await expect(p.getByTestId('viewer')).toBeVisible();
    await expect(p.getByTestId('viewer-title')).toHaveText('Show compartido');
    await p.getByTestId('viewer-who-select').selectOption({ label: labels[1] });
    await p.getByTestId('viewer-who-ok').click();
    await expect(p.getByTestId('viewer-me')).toContainText(labels[1]);
    // and so does the 3D view, whose code was cached with the rest
    await p.getByTestId('open-3d').click();
    await expect(p.getByTestId('view3d-canvas')).toBeVisible();
    await expect.poll(async () => (await hist(p)).some((h) => h.event === 'open')).toBe(true);
    await ctx.close();
  });
});

test.describe('3D view', () => {
  test('opens, switches cameras, follows the clock, and frees its GPU memory on close', async ({ page }) => {
    await makeShow(page, 8);
    for (let round = 0; round < 3; round++) {
      await page.getByTestId('open-3d').click();
      await expect(page.getByTestId('view3d-canvas')).toBeVisible();
      await expect(page.getByTestId('view3d-nowebgl')).toHaveCount(0);
      await expect
        .poll(async () => (await hist(page)).filter((h) => h.event === 'open').length)
        .toBe(round + 1);
      const open = (await hist(page)).filter((h) => h.event === 'open')[round];
      expect(open.geometries).toBeGreaterThan(5);
      expect(open.textures).toBeGreaterThanOrEqual(1);
      if (round > 0) {
        // opening again costs exactly what the first time cost: nothing was left behind
        const first = (await hist(page)).filter((h) => h.event === 'open')[0];
        expect(open.geometries).toBe(first.geometries);
        expect(open.textures).toBe(first.textures);
      }
      if (round === 0) {
        const stand = await v3(page);
        expect(stand.mode).toBe('stand');
        expect(stand.pos.y).toBeGreaterThan(5);
        // drone: up and away from the stand position
        await page.getByTestId('cam-drone').click();
        // steep: much higher than it is far from the show
        await expect
          .poll(
            async () => {
              const c = await v3(page);
              return c.pos.y / Math.max(0.1, Math.hypot(c.pos.x - c.look.x, c.pos.z - c.look.z));
            },
            { timeout: 8000 },
          )
          .toBeGreaterThan(2.5);
        // a pie: at eye height, on the performer
        await page.getByTestId('cam-foot').click();
        await expect(page.getByTestId('view3d-who')).toBeVisible();
        await expect.poll(async () => (await v3(page)).pos.y, { timeout: 8000 }).toBeLessThan(2.2);
        await page.getByTestId('cam-free').click();
        expect((await v3(page)).mode).toBe('free');
        await page.getByTestId('cam-stand').click();
        // playing: the clock advances and the picture keeps rendering
        const f0 = await page.evaluate(() => (window as unknown as W).__view3d!.frames());
        const t0 = (await state(page)).time;
        await page.getByTestId('play').click();
        await expect.poll(async () => (await state(page)).time, { timeout: 8000 }).toBeGreaterThan(t0 + 2);
        await page.waitForTimeout(1500);
        const fps = await page.evaluate(() => (window as unknown as W).__view3d!.fps());
        const f1 = await page.evaluate(() => (window as unknown as W).__view3d!.frames());
        expect(f1).toBeGreaterThan(f0 + 5);
        test.info().annotations.push({
          type: 'fps',
          description: `8 performers: ${fps.toFixed(1)} fps (software GL)`,
        });
        console.log(`[3d] ${test.info().project.name} 8 performers: ${fps.toFixed(1)} fps`);
        await page.getByTestId('play').click();
      }
      await page.getByTestId('view3d-close').click();
      await expect(page.getByTestId('view3d')).toHaveCount(0);
      await expect
        .poll(async () => (await hist(page)).filter((h) => h.event === 'close').length)
        .toBe(round + 1);
      const close = (await hist(page)).filter((h) => h.event === 'close')[round];
      expect(close).toMatchObject({ geometries: 0, textures: 0 });
      expect(await page.evaluate(() => (window as unknown as W).__view3d)).toBeUndefined();
    }
    // the flat editor is back and working
    await expect(page.getByTestId('venue-canvas')).toBeVisible();
  });

  test('200 performers: frame rate', async ({ page }) => {
    await openProject(page, 'field', 'Banda grande');
    // every instrument, so every figure type is on screen
    const kinds = [
      'trumpet',
      'trombone',
      'baritone',
      'tuba',
      'sax',
      'clarinet',
      'flute',
      'lyra',
      'snare',
      'bass',
      'cymbals',
      'tenors',
      'guard',
      'baton',
      'drummajor',
    ];
    for (let i = 0; i < kinds.length; i++)
      await addPerformers(page, i === 0 ? 18 : 13, kinds[i], i === kinds.length - 1);
    await page.getByTestId('set-add').click();
    const s = await state(page);
    const ids = s.performers.map((p) => p.id);
    expect(ids).toHaveLength(200);
    await page.evaluate(
      (all) => (window as unknown as { __compas: { select(i: string[]): void } }).__compas.select(all),
      ids,
    );
    await page.getByTestId('open-transform').click();
    await page.getByTestId('sheet-close').click();
    await page.getByTestId('open-3d').click();
    await expect(page.getByTestId('view3d-canvas')).toBeVisible();
    const f0 = await page.evaluate(() => (window as unknown as W).__view3d!.frames());
    await page.getByTestId('play').click();
    await page.waitForTimeout(3000);
    const f1 = await page.evaluate(() => (window as unknown as W).__view3d!.frames());
    const fps = await page.evaluate(() => (window as unknown as W).__view3d!.fps());
    const st = await page.evaluate(() => (window as unknown as W).__view3d!.stats());
    const lod = await page.evaluate(() => (window as unknown as W).__view3d!.lod());
    console.log(
      `[3d] ${test.info().project.name} 200 performers: ${fps.toFixed(1)} fps, ${st.calls} draw calls, ${st.triangles} triangles, full/simple figures ${lod.hi}/${lod.lo}`,
    );
    test
      .info()
      .annotations.push({ type: 'fps', description: `200 performers: ${fps.toFixed(1)} fps (software GL)` });
    // few draw calls however many performers: the figures are instanced per instrument and level of detail
    expect(st.calls).toBeLessThan(60);
    // software GL on a CI box can be very slow: this only proves it keeps drawing
    expect(f1 - f0).toBeGreaterThanOrEqual(2);
    await page.getByTestId('play').click();
  });

  test('without WebGL it says so and the editor keeps working', async ({ page }) => {
    await page.addInitScript(() => {
      const orig = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (
        this: HTMLCanvasElement,
        type: string,
        ...a: unknown[]
      ) {
        if (/webgl/i.test(type)) return null;
        return (orig as (...x: unknown[]) => unknown).call(this, type, ...a) as never;
      } as typeof orig;
    });
    await makeShow(page, 3);
    await page.getByTestId('open-3d').click();
    await expect(page.getByTestId('view3d-nowebgl')).toBeVisible();
    await page.getByTestId('view3d-close').click();
    await expect(page.getByTestId('view3d')).toHaveCount(0);
    await expect(page.getByTestId('venue-canvas')).toBeVisible();
  });

  test('prefers-reduced-motion: no drift, no easing of the camera', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await makeShow(page, 4);
    await page.getByTestId('open-3d').click();
    await expect(page.getByTestId('view3d-canvas')).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as W).__view3d!.reduced)).toBe(true);
    await page.getByTestId('cam-drone').click();
    await page.waitForTimeout(300);
    const a = await v3(page);
    await page.waitForTimeout(900);
    const b = await v3(page);
    expect(b.pos).toEqual(a.pos);
  });

  test('viewer music: wrong file warns, right file syncs and is remembered for the next visit', async ({
    page,
    browser,
  }) => {
    await setup(page, 24); // street show with the click track loaded
    const link = await shareLink(page);
    const ctx = await freshContext(browser, page);
    const v = await ctx.newPage();
    await v.goto(link);
    await v.getByTestId('viewer-who-skip').click();
    await expect(v.getByTestId('viewer-music-hint')).toContainText('click-120.wav');
    // a 2 s silent WAV that is clearly not the song
    const n = 2 * 8000;
    const wavBuf = Buffer.alloc(44 + n * 2);
    wavBuf.write('RIFF', 0);
    wavBuf.writeUInt32LE(36 + n * 2, 4);
    wavBuf.write('WAVEfmt ', 8);
    wavBuf.writeUInt32LE(16, 16);
    wavBuf.writeUInt16LE(1, 20);
    wavBuf.writeUInt16LE(1, 22);
    wavBuf.writeUInt32LE(8000, 24);
    wavBuf.writeUInt32LE(16000, 28);
    wavBuf.writeUInt16LE(2, 32);
    wavBuf.writeUInt16LE(16, 34);
    wavBuf.write('data', 36);
    wavBuf.writeUInt32LE(n * 2, 40);
    await v
      .getByTestId('viewer-music-input')
      .setInputFiles({ name: 'otra.wav', mimeType: 'audio/wav', buffer: wavBuf });
    await expect(v.getByTestId('viewer-music-note')).toContainText('click-120.wav');
    await v.getByTestId('viewer-music-note').getByRole('button').click(); // remove
    await v.getByTestId('viewer-music-input').setInputFiles(WAV);
    await expect(v.getByTestId('viewer-music-note')).toContainText(/Music loaded|Música cargada/);
    await expect(v.getByTestId('viewer-music-note')).not.toContainText('click-120.wav');
    // next visit: the file is back without picking it again (it is saved a moment after loading)
    await expect
      .poll(() => v.evaluate(() => localStorage.getItem('compas.viewer.audio')))
      .toContain('click-120.wav');
    await v.reload();
    await v
      .getByTestId('viewer-who-skip')
      .click({ timeout: 2000 })
      .catch(() => {});
    await expect(v.getByTestId('viewer-music-note')).toBeVisible();
    await expect(v.getByTestId('viewer-music-hint')).toHaveCount(0);
    await ctx.close();
  });

  test('viewer: 3D opens from the shared link', async ({ page, browser }) => {
    await makeShow(page, 4);
    const link = await shareLink(page);
    const ctx = await freshContext(browser, page);
    const v = await ctx.newPage();
    await v.goto(link);
    await v.getByTestId('viewer-who-skip').click();
    await v.getByTestId('open-3d').click();
    await expect(v.getByTestId('view3d-canvas')).toBeVisible();
    await expect.poll(async () => (await hist(v)).some((h) => h.event === 'open')).toBe(true);
    await v.getByTestId('cam-drone').click();
    await v.getByTestId('view3d-close').click();
    await expect.poll(async () => (await hist(v)).some((h) => h.event === 'close')).toBe(true);
    await ctx.close();
  });

  test('real touch: one finger orbits, pinch zooms, two fingers pan', async ({ page }, info) => {
    test.skip(info.project.name !== 'mobile', 'touch input is only emulated on the phone project');
    await makeShow(page, 6);
    await page.getByTestId('open-3d').click();
    await expect(page.getByTestId('view3d-canvas')).toBeVisible();
    await page.getByTestId('cam-free').click();
    await page.waitForTimeout(1500);
    const cdp: CDPSession = await page.context().newCDPSession(page);
    const box = (await page.getByTestId('view3d-canvas').boundingBox())!;
    const c = { x: box.x + box.width / 2, y: box.y + box.height * 0.6 };
    const send = (type: string, pts: { x: number; y: number; id: number }[]) =>
      cdp.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: pts.map((p) => ({ x: p.x, y: p.y, id: p.id, radiusX: 4, radiusY: 4, force: 1 })),
      });
    // a stale second pointer (its up/cancel never arrived) must not turn one finger into a pinch
    await page.evaluate(() => {
      const cv = document.querySelector('[data-testid="view3d-canvas"]')!;
      cv.dispatchEvent(
        new PointerEvent('pointerdown', {
          pointerId: 99,
          pointerType: 'touch',
          isPrimary: false,
          clientX: 20,
          clientY: 300,
        }),
      );
    });
    const o0 = (await v3(page)).orbit;
    // one finger, sideways: azimuth changes
    await send('touchStart', [{ ...c, id: 0 }]);
    for (let i = 1; i <= 12; i++) {
      await send('touchMove', [{ x: c.x + i * 12, y: c.y + i * 3, id: 0 }]);
      await page.waitForTimeout(16);
    }
    await send('touchEnd', []);
    await page.waitForTimeout(500);
    const o1 = (await v3(page)).orbit;
    expect(Math.abs(o1.theta - o0.theta)).toBeGreaterThan(0.3);
    expect(o1.phi).not.toBeCloseTo(o0.phi, 2);
    // pinch out: closer
    const at = (r: number) => [
      { x: c.x - r, y: c.y, id: 0 },
      { x: c.x + r, y: c.y, id: 1 },
    ];
    await send('touchStart', at(40));
    for (let i = 1; i <= 12; i++) {
      await send('touchMove', at(40 + i * 12));
      await page.waitForTimeout(16);
    }
    await send('touchEnd', []);
    await page.waitForTimeout(500);
    const o2 = (await v3(page)).orbit;
    expect(o2.radius).toBeLessThan(o1.radius * 0.8);
    // two fingers dragging together: the target slides
    const pair = (dx: number) => [
      { x: c.x - 50 + dx, y: c.y, id: 0 },
      { x: c.x + 50 + dx, y: c.y, id: 1 },
    ];
    await send('touchStart', pair(0));
    for (let i = 1; i <= 12; i++) {
      await send('touchMove', pair(i * 10));
      await page.waitForTimeout(16);
    }
    await send('touchEnd', []);
    await page.waitForTimeout(500);
    const o3 = (await v3(page)).orbit;
    expect(Math.hypot(o3.target.x - o2.target.x, o3.target.z - o2.target.z)).toBeGreaterThan(0.5);
    expect(o3.radius).toBeCloseTo(o2.radius, 0);
  });

  test('a drag in another camera mode takes over as free', async ({ page }) => {
    await makeShow(page, 3);
    await page.getByTestId('open-3d').click();
    await expect(page.getByTestId('view3d-canvas')).toBeVisible();
    const box = (await page.getByTestId('view3d-canvas').boundingBox())!;
    const c = { x: box.x + box.width / 2, y: box.y + box.height * 0.6 };
    await page.mouse.move(c.x, c.y);
    await page.mouse.down();
    await page.mouse.move(c.x + 80, c.y + 20, { steps: 8 });
    await page.mouse.up();
    expect(await page.evaluate(() => (window as unknown as W).__view3d!.mode())).toBe('free');
    await expect(page.getByTestId('cam-free')).toHaveAttribute('aria-pressed', 'true');
  });
});
