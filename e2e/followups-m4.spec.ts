import { expect, test } from '@playwright/test';
import { state } from './helpers';
import { audio, closeSheet, hideOpts, setup, showOpts, tab } from './music';

type Hook = { __compas: { scrub(t: number): void } };

test.describe('M3 follow-ups', () => {
  test.setTimeout(60_000);
  test('music sheet: three tabs, compact waveform, main actions visible without scrolling', async ({
    page,
  }, info) => {
    await setup(page);
    const sheet = page.getByTestId('sheet');
    await expect(page.getByTestId('music-tab-audio')).toBeVisible();
    await expect(page.getByTestId('music-tab-tempo')).toBeVisible();
    await expect(page.getByTestId('music-tab-settings')).toBeVisible();
    const inView = async (id: string) => {
      const s = (await sheet.boundingBox())!;
      const b = (await page.getByTestId(id).boundingBox())!;
      expect(b.y).toBeGreaterThanOrEqual(s.y - 1);
      expect(b.y + b.height).toBeLessThanOrEqual(s.y + s.height + 1);
    };
    await tab(page, 'audio');
    await expect(page.getByTestId('music-bpm')).toHaveCount(0);
    await inView('music-mark');
    await inView('offset-plus');
    await tab(page, 'tempo');
    await expect(page.getByTestId('music-mark')).toHaveCount(0);
    await inView('music-tap');
    await tab(page, 'settings');
    await expect(page.getByTestId('vol-music-sheet')).toBeVisible();
    if (info.project.name === 'mobile') {
      const w = await page.getByTestId('wave-sticky').boundingBox();
      expect(w!.height).toBeLessThanOrEqual(110);
    }
  });

  test('scrubbing while playing keeps playing from the new spot; while paused stays paused', async ({
    page,
  }) => {
    await setup(page);
    await closeSheet(page);
    await page.getByTestId('play').click();
    await expect.poll(async () => (await audio(page)).running).toBe(true);
    await page.evaluate(() => (window as unknown as Hook).__compas.scrub(30));
    await page.waitForTimeout(300);
    expect((await state(page)).playing).toBe(true);
    expect((await state(page)).time).toBeGreaterThan(30);
    expect((await audio(page)).running).toBe(true);
    // the timeline rail itself
    const sc = (await page.getByTestId('scrubber').boundingBox())!;
    await page.mouse.click(sc.x + sc.width * 0.25, sc.y + sc.height / 2);
    await page.waitForTimeout(250);
    const s = await state(page);
    expect(s.playing).toBe(true);
    expect(s.time).toBeGreaterThan(8);
    expect(s.time).toBeLessThan(14);
    await page.getByTestId('play').click();
    await expect.poll(async () => (await audio(page)).paused).toBe(true);
    await page.mouse.click(sc.x + sc.width * 0.75, sc.y + sc.height / 2);
    await page.waitForTimeout(200);
    expect((await state(page)).playing).toBe(false);
    expect((await audio(page)).paused).toBe(true);
  });

  test('a short loop restarts without drifting from the audio (< 30 ms)', async ({ page }) => {
    await setup(page, 8); // 8 counts = 4 s of music
    await closeSheet(page);
    await showOpts(page);
    await page.getByTestId('loop').check();
    await hideOpts(page);
    await page.getByTestId('play').click();
    await expect.poll(async () => (await audio(page)).running).toBe(true);
    let wraps = 0;
    let last = -1;
    let worst = 0;
    const t0 = Date.now();
    while (Date.now() - t0 < 9500) {
      const a = await audio(page);
      if (a.time < last - 1) wraps++;
      last = a.time;
      if (a.sample && wraps > 0) {
        const d = Math.abs(a.sample.anim - a.sample.audio);
        worst = Math.max(worst, d);
      }
      await page.waitForTimeout(40);
    }
    expect(wraps).toBeGreaterThanOrEqual(2);
    expect((await state(page)).playing).toBe(true);
    expect(worst).toBeLessThan(0.03);
  });

  test('play intro starts the audio from its beginning, before the first downbeat', async ({ page }) => {
    await setup(page);
    await tab(page, 'audio');
    for (let i = 0; i < 30; i++) await page.getByTestId('offset-plus').click();
    expect((await state(page)).music.offset).toBeCloseTo(0.3, 3);
    await closeSheet(page);
    await page.getByTestId('play').click();
    await expect.poll(async () => (await audio(page)).running).toBe(true);
    expect((await audio(page)).currentTime).toBeGreaterThan(0.25); // default: from the first downbeat
    await page.getByTestId('play').click();
    await tab(page, 'settings');
    await page.getByTestId('play-intro').check();
    expect((await state(page)).music.playIntro).toBe(true);
    await closeSheet(page);
    await page.evaluate(() => (window as unknown as Hook).__compas.scrub(0));
    await page.getByTestId('play').click();
    await expect.poll(async () => (await audio(page)).running).toBe(true);
    const a = await audio(page);
    expect(a.currentTime).toBeLessThan(0.3);
    expect((await state(page)).time).toBeLessThan(0.3);
  });
});
