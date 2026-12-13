import { expect, test, type Page } from '@playwright/test';
import {
  addPerformers,
  ctrlHandles,
  drag,
  Finger,
  openProject,
  seek,
  select,
  state,
  toPage,
  type Pt,
} from './helpers';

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

// ---- M2: animation -------------------------------------------------------------------------

/** Field project, n performers, set 2 with performer 0 moved far away. Returns ids and both positions. */
async function twoSets(page: Page, n = 6) {
  await openProject(page, 'field');
  await addPerformers(page, n);
  await page.getByTestId('fit').click();
  await page.getByTestId('tool-select').click();
  await page.getByTestId('set-add').click();
  await page.keyboard.press('Escape');
  const s0 = await state(page);
  const id = s0.performers[0].id;
  const a = s0.positions[id];
  const from = await toPage(page, a);
  const to = await toPage(page, { x: a.x + 24, y: a.y - 12 });
  await drag(page, from, to);
  const s1 = await state(page);
  expect(s1.sets).toHaveLength(2);
  const b = s1.sets[1].positions[id];
  expect(b).not.toEqual(s1.sets[0].positions[id]);
  return { ids: s0.performers.map((p) => p.id), id, a: s1.sets[0].positions[id], b };
}

/** Options live behind a toggle on phones and are always visible on desktop. */
async function showOpts(page: Page) {
  if (!(await page.getByTestId('tempo').isVisible())) await page.getByTestId('anim-options').click();
}
async function hideOpts(page: Page) {
  if ((await page.getByTestId('anim-options').isVisible()) && (await page.getByTestId('tempo').isVisible()))
    await page.getByTestId('anim-options').click();
}

const near = (p: Pt, q: Pt, tol = 0.05) => Math.hypot(p.x - q.x, p.y - q.y) < tol;

test.describe('animation', () => {
  test('timeline readout, next/prev set and count, Home/End and arrow keys', async ({ page }) => {
    const { id, a, b } = await twoSets(page);
    let s = await state(page);
    expect(s.total).toBe(16);
    await page.getByTestId('set-chip').first().click();
    await expect(page.getByTestId('anim-readout')).toHaveText('Set 1 · inicio');
    await page.getByTestId('next-count').click();
    s = await state(page);
    expect(s.time).toBe(1);
    expect(s.editable).toBe(false);
    await expect(page.getByTestId('anim-readout')).toHaveText('Set 2 · conteo 1/16');
    await page.getByTestId('next-count').click();
    await page.getByTestId('prev-count').click();
    expect((await state(page)).time).toBe(1);
    await page.getByTestId('next-set').click();
    s = await state(page);
    expect(s.time).toBe(16);
    expect(s.editable).toBe(true);
    expect(s.curSet).toBe(1);
    await page.getByTestId('prev-set').click();
    expect((await state(page)).time).toBe(0);
    // keyboard, nothing selected
    await page.keyboard.press('Escape');
    await page.getByTestId('venue-canvas').hover();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    expect((await state(page)).time).toBe(2);
    await page.keyboard.press('ArrowLeft');
    expect((await state(page)).time).toBe(1);
    await page.keyboard.press('End');
    expect((await state(page)).time).toBe(16);
    await page.keyboard.press('Home');
    expect((await state(page)).time).toBe(0);
    // interpolated position at count 4 (4/16 of the way, constant step)
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    s = await state(page);
    expect(s.time).toBe(4);
    const exp = { x: a.x + (b.x - a.x) * 0.25, y: a.y + (b.y - a.y) * 0.25 };
    expect(near(s.animPositions[id], exp)).toBe(true);
    // the dot is really drawn there
    const pg = await toPage(page, exp);
    const px = await page.evaluate(
      ([x, y]) => {
        const c = document.querySelector('canvas')!;
        const r = c.getBoundingClientRect();
        const d = c
          .getContext('2d')!
          .getImageData((x - r.left) * devicePixelRatio, (y - r.top) * devicePixelRatio, 1, 1).data;
        return [d[0], d[1], d[2]];
      },
      [pg.x, pg.y],
    );
    expect(px.join()).not.toBe('0,0,0');
    // "back to set" button leaves the read-only view
    await page.getByTestId('return-to-set').click();
    s = await state(page);
    expect(s.editable).toBe(true);
    expect(s.time).toBe(0);
    await expect(page.getByTestId('return-to-set')).toHaveCount(0);
  });

  test('play runs the clock, position mid-transition matches the straight line, and it stops at the end', async ({
    page,
  }) => {
    const { id, a, b } = await twoSets(page);
    await page.getByTestId('set-chip').first().click();
    await showOpts(page);
    await page.getByTestId('tempo').fill('240'); // 4 counts per second
    await page.getByTestId('tempo').blur();
    await hideOpts(page);
    await page.getByTestId('play').click();
    await expect.poll(async () => (await state(page)).playing).toBe(true);
    await expect.poll(async () => (await state(page)).time, { timeout: 5000 }).toBeGreaterThan(5);
    await page.getByTestId('play').click(); // pause mid-transition
    const s = await state(page);
    expect(s.playing).toBe(false);
    expect(s.time).toBeGreaterThan(5);
    expect(s.time).toBeLessThan(16);
    expect(s.editable).toBe(false);
    const u = s.time / 16;
    const exp = { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u };
    expect(near(s.animPositions[id], exp, 0.01)).toBe(true);
    // resume and run to the end: stops on the last set, editable again
    await page.getByTestId('play').click();
    await expect.poll(async () => (await state(page)).playing, { timeout: 8000 }).toBe(false);
    const e = await state(page);
    expect(e.time).toBe(16);
    expect(e.editable).toBe(true);
    expect(e.curSet).toBe(1);
    // play again from the end restarts from the beginning
    await page.getByTestId('play').click();
    await expect.poll(async () => (await state(page)).time).toBeLessThan(8);
    await page.getByTestId('play').click();
  });

  test('scrubber drag moves the clock; a set marker snaps; Space toggles playback', async ({ page }) => {
    await twoSets(page);
    const sc = (await page.getByTestId('scrubber').boundingBox())!;
    const y = sc.y + sc.height / 2;
    const rail0 = sc.x + 14;
    const railW = sc.width - 28;
    await page.mouse.move(rail0 + 2, y);
    await page.mouse.down();
    await page.mouse.move(rail0 + railW * 0.5, y, { steps: 8 });
    let s = await state(page);
    expect(s.time).toBeGreaterThan(6);
    expect(s.time).toBeLessThan(10);
    expect(s.editable).toBe(false);
    await page.mouse.move(rail0 + railW - 3, y, { steps: 6 });
    await page.mouse.up();
    s = await state(page);
    expect(s.time).toBe(16); // magnet to the last set
    expect(s.editable).toBe(true);
    await expect(page.getByTestId('set-marker')).toHaveCount(2);
    await expect(page.getByTestId('set-label').first()).toBeVisible();
    // Space plays and pauses
    await page.getByTestId('venue-canvas').hover();
    await page.keyboard.press('Home');
    await page.keyboard.press('Space');
    await expect.poll(async () => (await state(page)).playing).toBe(true);
    await page.keyboard.press('Space');
    await expect.poll(async () => (await state(page)).playing).toBe(false);
  });

  test('editing is disabled while playing; tapping the canvas pauses; read-only between sets', async ({
    page,
  }) => {
    const { id } = await twoSets(page);
    await page.keyboard.press('Escape');
    await page.getByTestId('set-chip').first().click();
    const before = (await state(page)).sets;
    await page.getByTestId('play').click();
    await expect.poll(async () => (await state(page)).playing).toBe(true);
    await expect.poll(async () => (await state(page)).time).toBeGreaterThan(0.5); // away from the set
    await expect(page.getByTestId('open-performers')).toBeDisabled();
    await expect(page.getByTestId('open-path')).toBeDisabled();
    await expect(page.getByTestId('undo')).toBeDisabled();
    await expect(page.getByTestId('readonly-note')).toBeVisible();
    // a tap on the canvas pauses
    const c = (await page.getByTestId('venue-canvas').boundingBox())!;
    await page.mouse.click(c.x + 6, c.y + c.height - 6);
    await expect.poll(async () => (await state(page)).playing).toBe(false);
    // still between sets: dragging a dot changes nothing
    let s = await state(page);
    expect(s.editable).toBe(false);
    const from = await toPage(page, s.animPositions[id]);
    await drag(page, from, { x: from.x + 40, y: from.y + 20 });
    s = await state(page);
    expect(s.sets.map((x) => x.positions)).toEqual(before.map((x) => x.positions));
    expect(s.selection).toEqual([]);
    // sets cannot be added either
    await expect(page.getByTestId('set-add')).toBeDisabled();
    await page.getByTestId('return-to-set').click();
    expect((await state(page)).editable).toBe(true);
    await expect(page.getByTestId('open-performers')).toBeEnabled();
  });

  test('hold counts mark time before moving on', async ({ page }) => {
    const { id, a, b } = await twoSets(page);
    await page.getByTestId('set-chip').first().click();
    await page.getByTestId('set-edit').click();
    await page.getByTestId('set-hold').fill('4');
    await page.getByTestId('set-hold').blur();
    await page.getByTestId('set-edit').click();
    let s = await state(page);
    expect(s.sets[0].hold).toBe(4);
    expect(s.total).toBe(20);
    await expect(page.getByTestId('hold-band')).toHaveCount(1);
    await page.evaluate(() =>
      (window as unknown as { __compas: { seek(t: number): void } }).__compas.seek(3),
    );
    s = await state(page);
    expect(s.editable).toBe(true); // holding in place on the set
    expect(near(s.animPositions[id], a, 1e-9)).toBe(true);
    await expect(page.getByTestId('anim-readout')).toHaveText('Set 1 · pausa 3/4');
    await page.evaluate(() =>
      (window as unknown as { __compas: { seek(t: number): void } }).__compas.seek(12),
    );
    s = await state(page);
    expect(s.editable).toBe(false);
    expect(near(s.animPositions[id], { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, 0.01)).toBe(true);
    await page.evaluate(() =>
      (window as unknown as { __compas: { seek(t: number): void } }).__compas.seek(20),
    );
    s = await state(page);
    expect(s.curSet).toBe(1);
    expect(near(s.animPositions[id], b, 1e-9)).toBe(true);
    // undo restores the old timeline
    await page.getByTestId('set-chip').first().click();
    await page.getByTestId('undo').click();
    expect((await state(page)).total).toBe(16);
  });

  test('curved path: toggle, drag the control handle, mid-point leaves the straight line; reset', async ({
    page,
  }) => {
    const { id, a, b } = await twoSets(page);
    await page.getByTestId('set-chip').nth(1).click();
    await select(page, [id]);
    await page.getByTestId('open-path').click();
    await expect(page.getByTestId('path-step')).toContainText('a 5');
    await expect(page.getByTestId('path-straight')).toBeDisabled();
    await page.getByTestId('path-curve').click();
    let hs = await ctrlHandles(page);
    expect(hs).toHaveLength(1);
    let s = await state(page);
    expect(s.sets[1].positions[id].path).toBe('curve');
    await page.getByTestId('sheet-close').click();
    // default bow is a quarter of the length to one side: mid is off the straight line
    const mid = (t: number) => seekAndRead(page, t, id);
    const m0 = await mid(8);
    const straightMid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    expect(Math.hypot(m0.x - straightMid.x, m0.y - straightMid.y)).toBeGreaterThan(1);
    // back to the set and drag the handle by 10 steps
    await page.getByTestId('set-chip').nth(1).click();
    await select(page, [id]);
    hs = await ctrlHandles(page);
    const h0 = await toPage(page, hs[0].pt);
    await drag(page, h0, { x: h0.x + 30, y: h0.y + 30 });
    const hs2 = await ctrlHandles(page);
    expect(Math.hypot(hs2[0].pt.x - hs[0].pt.x, hs2[0].pt.y - hs[0].pt.y)).toBeGreaterThan(1);
    const m1 = await mid(8);
    expect(Math.hypot(m1.x - m0.x, m1.y - m0.y)).toBeGreaterThan(0.5);
    // performers and endpoints are unchanged by the handle
    s = await state(page);
    expect(s.sets[1].positions[id]).toMatchObject({ x: b.x, y: b.y, path: 'curve' });
    // undo returns the handle; reset to straight removes the curve
    await page.getByTestId('set-chip').nth(1).click();
    await page.getByTestId('undo').click();
    await select(page, [id]);
    expect((await ctrlHandles(page))[0].pt).toEqual(hs[0].pt);
    await page.getByTestId('open-path').click();
    await page.getByTestId('path-straight').click();
    expect(await ctrlHandles(page)).toHaveLength(0);
    s = await state(page);
    expect(s.sets[1].positions[id].path).toBeUndefined();
    expect(s.sets[1].positions[id].ctrl).toBeUndefined();
    const m2 = await mid(8);
    expect(near(m2, straightMid, 0.01)).toBe(true);
  });

  test('metronome clicks once per count, accent on each measure downbeat; trails toggle; easing setting', async ({
    page,
  }) => {
    await twoSets(page);
    await page.getByTestId('set-chip').first().click();
    await showOpts(page);
    await page.getByTestId('tempo').fill('300');
    await page.getByTestId('tempo').blur();
    await page.getByTestId('speed').selectOption('2');
    await page.getByTestId('metronome').check();
    await page.getByTestId('trails').check();
    await page.getByTestId('easing-ease').click();
    expect((await state(page)).settings).toMatchObject({ tempo: 300, easing: 'ease' });
    await hideOpts(page);
    const clicks0 = await page.evaluate(() =>
      (window as unknown as { __compas: { clicks(): { ticks: number } } }).__compas.clicks(),
    );
    expect(clicks0.ticks).toBe(0);
    await page.getByTestId('play').click();
    await expect.poll(async () => (await state(page)).playing).toBe(false);
    const c = await page.evaluate(() =>
      (window as unknown as { __compas: { clicks(): { ticks: number; accents: number } } }).__compas.clicks(),
    );
    expect(c.ticks).toBe(16); // counts 1..16
    expect(c.accents).toBe(4); // downbeats of measures 1-4 (counts 4, 8, 12, 16)
  });

  test('200 performers play smoothly (draw time per frame)', async ({ page }) => {
    await openProject(page, 'field');
    await addPerformers(page, 100, 'trumpet');
    await addPerformers(page, 100, 'tuba');
    await page.getByTestId('fit').click();
    await page.getByTestId('tool-select').click();
    await page.getByTestId('set-add').click();
    await page.getByTestId('open-transform').click();
    await page.keyboard.press('Control+a');
    await page.getByTestId('rot-plus').click(); // moves everybody in set 2
    await page.getByTestId('sheet-close').click();
    await page.getByTestId('set-chip').first().click();
    await showOpts(page);
    await page.getByTestId('trails').check();
    await hideOpts(page);
    await page.evaluate(() => (window as unknown as { __compas: { perf(): unknown } }).__compas.perf());
    await page.getByTestId('play').click();
    await page.waitForTimeout(2000);
    const p = await page.evaluate(() =>
      (
        window as unknown as { __compas: { perf(): { frames: number; avgMs: number; maxMs: number } } }
      ).__compas.perf(),
    );
    await page.getByTestId('play').click();
    expect(p.frames).toBeGreaterThan(40); // well above 20 fps even on a slow runner
    expect(p.avgMs).toBeLessThan(10);
  });
});

async function seekAndRead(page: Page, t: number, id: string): Promise<Pt> {
  await seek(page, t);
  return (await state(page)).animPositions[id];
}

test.describe('real touch (mobile)', () => {
  test.skip(({ isMobile }) => !isMobile, 'touch only');

  test('scrub by touch, play and pause by touch, tap canvas pauses, bend a path by touch', async ({
    page,
  }) => {
    const { id } = await twoSets(page);
    const f = new Finger(page, await page.context().newCDPSession(page));
    await page.keyboard.press('Escape');
    await page.getByTestId('set-chip').first().click();
    const sc = (await page.getByTestId('scrubber').boundingBox())!;
    const y = sc.y + sc.height / 2;
    // touch-drag the thumb from the start to the middle of the timeline
    await f.drag({ x: sc.x + 16, y }, { x: sc.x + sc.width / 2, y }, 12);
    let s = await state(page);
    expect(s.time).toBeGreaterThan(6);
    expect(s.time).toBeLessThan(10);
    expect(s.editable).toBe(false);
    // a tap on the timeline jumps there
    await f.tap({ x: sc.x + 14 + (sc.width - 28) * 0.25, y });
    s = await state(page);
    expect(s.time).toBeGreaterThan(2.5);
    expect(s.time).toBeLessThan(5.5);
    // play / pause by touch
    const play = (await page.getByTestId('play').boundingBox())!;
    expect(play.width).toBeGreaterThanOrEqual(44);
    expect(play.height).toBeGreaterThanOrEqual(44);
    const t0 = s.time;
    await f.tap({ x: play.x + play.width / 2, y: play.y + play.height / 2 });
    await expect.poll(async () => (await state(page)).time).toBeGreaterThan(t0 + 1);
    expect((await state(page)).playing).toBe(true);
    await f.tap({ x: play.x + play.width / 2, y: play.y + play.height / 2 });
    s = await state(page);
    expect(s.playing).toBe(false);
    // play again, then a tap on the canvas pauses
    await f.tap({ x: play.x + play.width / 2, y: play.y + play.height / 2 });
    await expect.poll(async () => (await state(page)).playing).toBe(true);
    const c = (await page.getByTestId('venue-canvas').boundingBox())!;
    await f.tap({ x: c.x + 10, y: c.y + c.height - 10 });
    await expect.poll(async () => (await state(page)).playing).toBe(false);
    // back on set 2: curve the path and drag the handle with a finger
    await page.getByTestId('set-chip').nth(1).click();
    await select(page, [id]);
    await page.getByTestId('open-path').click();
    await page.getByTestId('path-curve').click();
    await page.getByTestId('sheet-close').click();
    const hs = await ctrlHandles(page);
    expect(hs).toHaveLength(1);
    const h = await toPage(page, hs[0].pt);
    await f.drag(h, { x: h.x + 25, y: h.y + 25 });
    const hs2 = await ctrlHandles(page);
    expect(Math.hypot(hs2[0].pt.x - hs[0].pt.x, hs2[0].pt.y - hs[0].pt.y)).toBeGreaterThan(0.5);
  });

  test('the transport and options stay within the screen on a phone', async ({ page }) => {
    await twoSets(page);
    const vp = page.viewportSize()!;
    for (const tid of ['transport', 'scrubber', 'sets-strip']) {
      const b = (await page.getByTestId(tid).boundingBox())!;
      expect(b.x).toBeGreaterThanOrEqual(-0.5);
      expect(b.x + b.width).toBeLessThanOrEqual(vp.width + 0.5);
      expect(b.y + b.height).toBeLessThanOrEqual(vp.height + 0.5);
    }
    for (const tid of ['prev-set', 'prev-count', 'play', 'next-count', 'next-set', 'anim-options']) {
      const b = (await page.getByTestId(tid).boundingBox())!;
      expect(b.width).toBeGreaterThanOrEqual(44);
      expect(b.height).toBeGreaterThanOrEqual(44);
      expect(b.x + b.width).toBeLessThanOrEqual(vp.width);
    }
    await page.getByTestId('anim-options').click();
    const o = (await page.getByTestId('anim-opts').boundingBox())!;
    expect(o.x).toBeGreaterThanOrEqual(0);
    expect(o.x + o.width).toBeLessThanOrEqual(vp.width);
    const cv = (await page.getByTestId('venue-canvas').boundingBox())!;
    expect(cv.height).toBeGreaterThan(vp.height * 0.4); // the canvas keeps most of the screen
  });
});

// ---- QA fixes -----------------------------------------------------------------------------

/** Control point after the segment a-b became a2-b2, keeping its place relative to the segment (complex ratio). */
function follow(c: Pt, a: Pt, b: Pt, a2: Pt, b2: Pt): Pt {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const d2 = dx * dx + dy * dy;
  const zx = ((c.x - a.x) * dx + (c.y - a.y) * dy) / d2;
  const zy = ((c.y - a.y) * dx - (c.x - a.x) * dy) / d2;
  const ex = b2.x - a2.x;
  const ey = b2.y - a2.y;
  return { x: a2.x + zx * ex - zy * ey, y: a2.y + zx * ey + zy * ex };
}

test.describe('curves follow their dots', () => {
  test('dragging the destination or the origin dot, a group rotation and undo keep the bow', async ({
    page,
  }) => {
    const { ids, id } = await twoSets(page);
    await page.getByTestId('set-chip').nth(1).click();
    await select(page, [id]);
    await page.getByTestId('open-path').click();
    await page.getByTestId('path-curve').click();
    await page.getByTestId('sheet-close').click();
    let s = await state(page);
    const c0 = s.sets[1].positions[id].ctrl!;
    const a = s.sets[0].positions[id];
    const b0 = s.sets[1].positions[id];

    // 1) drag the destination dot
    const from = await toPage(page, b0);
    await drag(page, from, await toPage(page, { x: b0.x - 6, y: b0.y + 5 }));
    s = await state(page);
    const b1 = s.sets[1].positions[id];
    expect(near(b1, b0, 0.5)).toBe(false);
    const want1 = follow(c0, a, b0, a, b1);
    const c1 = s.sets[1].positions[id].ctrl!;
    expect(near(c1, want1, 1e-6)).toBe(true);
    expect(near(c1, c0, 0.5)).toBe(false);

    // 2) rotate the whole group in set 2: the curve of `id` follows its end
    await select(page, ids);
    await page.getByTestId('open-transform').click();
    await page.getByTestId('rot-plus').click();
    await page.getByTestId('sheet-close').click();
    s = await state(page);
    const b2 = s.sets[1].positions[id];
    expect(near(b2, b1, 0.5)).toBe(false);
    expect(near(s.sets[1].positions[id].ctrl!, follow(c1, a, b1, a, b2), 1e-6)).toBe(true);

    // 3) undo the rotation, then the drag: the original control point is back exactly
    await page.getByTestId('undo').click();
    s = await state(page);
    expect(s.sets[1].positions[id].ctrl).toEqual(c1);
    await page.getByTestId('undo').click();
    s = await state(page);
    expect(s.sets[1].positions[id].ctrl).toEqual(c0);
    await page.getByTestId('redo').click();
    await page.getByTestId('redo').click();
    s = await state(page);
    expect(near(s.sets[1].positions[id].ctrl!, follow(c1, a, b1, a, b2), 1e-6)).toBe(true);

    // 4) moving the origin dot (set 1) bends the path into set 2 along with it
    await page.getByTestId('set-chip').first().click();
    const ca = s.sets[1].positions[id].ctrl!;
    const aPage = await toPage(page, a);
    await drag(page, aPage, await toPage(page, { x: a.x + 4, y: a.y - 5 }));
    s = await state(page);
    const a2 = s.sets[0].positions[id];
    expect(near(a2, a, 0.5)).toBe(false);
    expect(near(s.sets[1].positions[id].ctrl!, follow(ca, a, b2, a2, b2), 1e-6)).toBe(true);
    await page.getByTestId('undo').click();
    expect((await state(page)).sets[1].positions[id].ctrl).toEqual(ca);
  });

  test('the dashed preview follows while dragging (handle stays attached)', async ({ page }) => {
    const { id } = await twoSets(page);
    await page.getByTestId('set-chip').nth(1).click();
    await select(page, [id]);
    await page.getByTestId('open-path').click();
    await page.getByTestId('path-curve').click();
    await page.getByTestId('sheet-close').click();
    const s = await state(page);
    const b = s.sets[1].positions[id];
    const from = await toPage(page, b);
    const to = await toPage(page, { x: b.x + 5, y: b.y + 5 });
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 6 });
    // mid-drag nothing is committed: the stored control point is still the old one
    expect((await state(page)).sets[1].positions[id].ctrl).toEqual(s.sets[1].positions[id].ctrl);
    await page.mouse.up();
    expect((await state(page)).sets[1].positions[id].ctrl).not.toEqual(s.sets[1].positions[id].ctrl);
  });
});

test.describe('curve handles on big selections', () => {
  test('at most 8 handles are shown, with a hint, and fewer selected shows them all', async ({ page }) => {
    await openProject(page, 'field');
    await addPerformers(page, 12);
    await page.getByTestId('set-add').click();
    await page.keyboard.press('Escape');
    const s0 = await state(page);
    const ids = s0.performers.map((p) => p.id);
    // move the whole group in set 2 so every path has length (a nudge moves the selection)
    await select(page, ids);
    await page.getByTestId('open-transform').click();
    await page.getByTestId('rot-plus').click();
    await page.getByTestId('sheet-close').click();
    await select(page, ids);
    await page.getByTestId('open-path').click();
    await page.getByTestId('path-curve').click();
    expect((await state(page)).sets[1].positions[ids[0]].path).toBe('curve');
    expect(await ctrlHandles(page)).toHaveLength(8);
    await expect(page.getByTestId('path-handles-cap')).toBeVisible();
    await select(page, ids.slice(0, 3));
    expect(await ctrlHandles(page)).toHaveLength(3);
    await expect(page.getByTestId('path-handles-cap')).toHaveCount(0);
  });
});

test.describe('step size with easing', () => {
  test('easing judges the peak stride: 16 steps in 16 counts is fine until the ease is on', async ({
    page,
  }) => {
    const { id, a } = await twoSets(page);
    await page.getByTestId('set-chip').nth(1).click();
    await select(page, [id]);
    // exactly 16 steps in the 16 counts of set 2
    const b = (await state(page)).positions[id];
    await drag(page, await toPage(page, b), await toPage(page, { x: a.x + 16, y: a.y }));
    const moved = (await state(page)).positions[id];
    expect(Math.hypot(moved.x - a.x, moved.y - a.y)).toBeCloseTo(16, 1);
    await page.getByTestId('open-path').click();
    await expect(page.getByTestId('path-summary')).not.toHaveClass(/warn/);
    await showOpts(page);
    await page.getByTestId('easing-ease').click();
    await expect(page.getByTestId('path-summary')).toHaveClass(/warn/);
    await expect(page.getByTestId('path-step')).toContainText('máximo');
    await page.getByTestId('easing-none').click();
    await expect(page.getByTestId('path-summary')).not.toHaveClass(/warn/);
  });
});

test.describe('phone landscape', () => {
  test.skip(({ isMobile }) => !isMobile, 'phone only');
  test('the canvas keeps its height and the options sit in a popover', async ({ page }) => {
    await twoSets(page);
    await page.setViewportSize({ width: 915, height: 412 });
    await expect(page.getByTestId('anim-options')).toBeVisible();
    await expect(page.getByTestId('tempo')).toBeHidden();
    const cv = (await page.getByTestId('venue-canvas').boundingBox())!;
    expect(cv.height).toBeGreaterThan(180);
    await page.getByTestId('anim-options').click();
    await expect(page.getByTestId('tempo')).toBeVisible();
    const o = (await page.getByTestId('anim-opts').boundingBox())!;
    expect(o.x + o.width).toBeLessThanOrEqual(915);
  });
});
