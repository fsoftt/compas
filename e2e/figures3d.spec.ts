import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { addPerformers, openProject, seek, select, state } from './helpers';

// WebGL in headless Chromium goes through SwiftShader (software); the fps numbers are rough.
test.use({
  launchOptions: {
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  },
});
test.setTimeout(180_000);

const OUT = process.env.FIG_DIR ?? 'test-results/fig3d';
const INSTRUMENTS = [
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

// big instruments or flags: stand further back
const TALL = ['tuba', 'guard', 'drummajor'];

type V3 = {
  stats(): { geometries: number; textures: number; calls: number; triangles: number };
  fps(): number;
  frames(): number;
  lod(): { hi: number; lo: number };
  pose(id: string):
    | {
        walk: number;
        phase: number;
        yaw: number;
        x: number;
        z: number;
        left: { thigh: number; knee: number };
        right: { thigh: number; knee: number };
      }
    | undefined;
  inspect(id: string, d: number, th?: number, h?: number, ly?: number, solo?: boolean): void;
  setMode(m: string): void;
  reduced: boolean;
};
type W = { __view3d?: V3 };
const hook = <T>(page: Page, fn: (v: V3) => T) =>
  page.evaluate(`(${fn.toString()})(window.__view3d)`) as Promise<T>;

test('one performer of every instrument: draws, photographs and frees its memory', async ({ page }) => {
  mkdirSync(OUT, { recursive: true });
  await page.addInitScript(() => ((window as unknown as { __view3dEnv?: boolean }).__view3dEnv = true));
  page.on('pageerror', (e) => console.log('[pageerror]', e.message.slice(0, 600)));
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 300));
  });
  await openProject(page, 'field', 'Instrumentos');
  const ids: string[] = [];
  for (const inst of INSTRUMENTS) {
    await addPerformers(page, 1, inst);
    ids.push((await state(page)).performers.at(-1)!.id);
  }
  await page.getByTestId('open-3d').click();
  await expect(page.getByTestId('view3d-canvas')).toBeVisible();
  const cv = page.getByTestId('view3d-canvas');
  await expect.poll(() => hook(page, (v) => v.frames())).toBeGreaterThan(1);
  const st = await hook(page, (v) => v.stats());
  console.log('[fig] stats', JSON.stringify(st));
  // 15 figure types x 1 performer: one mesh each (the far level of detail is empty and not drawn)
  expect(st.calls).toBeLessThan(60);
  expect(st.triangles).toBeGreaterThan(15 * 150);
  const full = !!process.env.FIG_FULL;
  const want = (process.env.FIG_ONLY ?? '').split(',').filter(Boolean);
  const views: [string, number][] = full
    ? [
        ['front', 0],
        ['side', 0.9],
        ['back', 2.6],
      ]
    : [['front', 0]];
  for (let i = 0; i < INSTRUMENTS.length; i++) {
    if (want.length && !want.includes(INSTRUMENTS[i])) continue;
    for (const [name, th] of views) {
      await page.evaluate(
        ([id, t, d]) =>
          (window as unknown as W).__view3d!.inspect(id as string, d as number, t as number, 1.6, 1.25, true),
        [ids[i], th, Number(process.env.FIG_DIST ?? (TALL.includes(INSTRUMENTS[i]) ? 3.6 : 2.6))],
      );
      await page.waitForTimeout(full ? 500 : 250);
      const png = await cv.screenshot({ path: join(OUT, `${INSTRUMENTS[i]}-${name}.png`) });
      expect(png.length).toBeGreaterThan(8000); // not an empty frame
    }
  }
  expect(errors.filter((e) => !/GPU stall|Service Worker/.test(e))).toEqual([]);
  await page.getByTestId('view3d-close').click();
  const h = await page.evaluate(
    () =>
      (window as unknown as { __view3dHistory: { event: string; geometries: number; textures: number }[] })
        .__view3dHistory,
  );
  expect(h.at(-1)).toMatchObject({ event: 'close', geometries: 0, textures: 0 });
});

test('names toggle adds one draw call and goes away again', async ({ page }) => {
  await openProject(page, 'field', 'Nombres');
  await addPerformers(page, 6, 'sax');
  await page.getByTestId('open-3d').click();
  await expect(page.getByTestId('view3d-canvas')).toBeVisible();
  await expect.poll(() => hook(page, (v) => v.frames())).toBeGreaterThan(1);
  const base = (await hook(page, (v) => v.stats())).calls;
  const tex = (await hook(page, (v) => v.stats())).textures;
  const btn = page.getByTestId('view3d-labels');
  await expect(btn).toHaveAttribute('aria-pressed', 'false');
  await btn.click();
  await expect(btn).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => (await hook(page, (v) => v.stats())).calls).toBe(base + 1);
  expect((await hook(page, (v) => v.stats())).textures).toBe(tex + 1);
  await btn.click();
  await expect.poll(async () => (await hook(page, (v) => v.stats())).calls).toBe(base);
  await expect.poll(async () => (await hook(page, (v) => v.stats())).textures).toBe(tex);
});

test('mixed band: marking time moves the legs (pose data), reduced motion keeps a still pose', async ({
  page,
}) => {
  await openProject(page, 'field', 'Paso');
  await addPerformers(page, 1, 'guard');
  await addPerformers(page, 1, 'trumpet');
  await page.getByTestId('set-add').click(); // a timeline to seek along
  const id = (await state(page)).performers[1].id;
  await page.getByTestId('open-3d').click();
  await expect(page.getByTestId('view3d-canvas')).toBeVisible();
  // the pose the shader was fed, not pixels: reliable on any GPU / device
  const pose = async (count: number) => {
    await seek(page, count);
    // wait until a frame has been stepped for this count (phase = pi * count + a tiny per-figure offset)
    // and the walk blend has settled back to marking time
    await expect
      .poll(async () => {
        const p = await page.evaluate((i) => (window as unknown as W).__view3d!.pose(i), id);
        return !!p && Math.abs(p.phase - Math.PI * count) < 0.4 && p.walk < 0.01;
      })
      .toBe(true);
    return page.evaluate((i) => (window as unknown as W).__view3d!.pose(i), id);
  };
  const a = (await pose(0))!;
  const b = (await pose(0.5))!;
  const c = (await pose(0))!;
  expect(a.walk).toBeLessThan(0.05); // standing in place: marking time
  const legs = (p: typeof a) => [p.left.thigh, p.left.knee, p.right.thigh, p.right.knee];
  expect(legs(b)).not.toEqual(legs(a)); // a knee is up on the half count
  expect(Math.max(b.left.knee, b.right.knee)).toBeGreaterThan(0.5);
  expect(legs(c)).toEqual(legs(a)); // and it is a pure function of the count
});

test('reduced motion: the figures stand still whatever the count', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openProject(page, 'field', 'Quieto');
  await addPerformers(page, 1, 'trumpet');
  await page.getByTestId('set-add').click();
  const id = (await state(page)).performers[0].id;
  await page.getByTestId('open-3d').click();
  await expect(page.getByTestId('view3d-canvas')).toBeVisible();
  expect(await hook(page, (v) => v.reduced)).toBe(true);
  const cv = page.getByTestId('view3d-canvas');
  const shot = async (count: number) => {
    await seek(page, count);
    await page.evaluate((i) => (window as unknown as W).__view3d!.inspect(i, 2.8, 0.9, 1.0, 0.7, true), id);
    await page.waitForTimeout(500);
    return (await cv.screenshot()).toString('base64');
  };
  await shot(0.5);
  expect(await shot(0.5)).toBe(await shot(1.5));
});

const BAND: [string, number][] = [
  ['trumpet', 7],
  ['trombone', 3],
  ['baritone', 3],
  ['tuba', 3],
  ['sax', 3],
  ['clarinet', 3],
  ['flute', 3],
  ['lyra', 2],
  ['snare', 3],
  ['bass', 1],
  ['cymbals', 2],
  ['tenors', 2],
  ['guard', 3],
  ['baton', 1],
  ['drummajor', 1],
];

test('band of 40 from the stands', async ({ page }) => {
  mkdirSync(OUT, { recursive: true });
  await page.addInitScript(() => ((window as unknown as { __view3dEnv?: boolean }).__view3dEnv = true));
  await openProject(page, 'field', 'Banda');
  for (const [inst, n] of BAND) await addPerformers(page, n, inst);
  await select(
    page,
    (await state(page)).performers.map((p) => p.id),
  );
  await page.getByTestId('open-shapes').click();
  await page.getByTestId('shape-block').click();
  await page.getByTestId('shape-spacing').fill('5');
  await page.getByTestId('shape-spacing').press('Tab');
  await page.getByTestId('shape-rows').fill('5');
  await page.getByTestId('shape-cols').fill('8');
  await page.getByTestId('shape-apply').click();
  await page.getByTestId('set-add').click();
  await seek(page, 0.5);
  const s = await state(page);
  console.log('[band]', s.performers.length, JSON.stringify(Object.values(s.positions).slice(0, 4)));
  await page.getByTestId('open-3d').click();
  await expect(page.getByTestId('view3d-canvas')).toBeVisible();
  await page.getByTestId('cam-stand').click();
  await page.waitForTimeout(3500);
  await page.getByTestId('view3d-canvas').screenshot({ path: join(OUT, 'band-stand.png') });
});
