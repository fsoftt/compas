import { expect, test } from '@playwright/test';
import { addPerformers, openProject, state } from './helpers';
import { audio, closeSheet, hideOpts, setup, showOpts } from './music';

// Runs alone (see playwright.config.ts): a loaded machine starves the audio clock and says nothing about the app.
test.describe('music sync', () => {
  test('play with audio: the animation follows the audio clock; speed and volume controls', async ({
    page,
  }) => {
    await setup(page);
    await closeSheet(page);
    const s0 = await state(page);
    expect(s0.total).toBe(40);
    // playback rate: speeds outside 0.5-1.5 are disabled once there is music
    await showOpts(page);
    await expect(page.getByTestId('speed').locator('option[value="2"]')).toBeDisabled();
    await expect(page.getByTestId('speed').locator('option[value="1"]')).toBeEnabled();
    await expect(page.getByTestId('vol-music')).toBeVisible();
    await hideOpts(page);

    await page.getByTestId('play').click();
    await expect.poll(async () => (await audio(page)).running).toBe(true);
    const a = await audio(page);
    expect(a.failed).toBe(false);
    expect(a.preservesPitch).toBe(true);
    // sample the frame clocks for several seconds (audio and animation taken in the same frame)
    const frames: { wall: number; audio: number; anim: number }[] = [];
    for (let i = 0; i < 80; i++) {
      await page.waitForTimeout(100);
      const x = (await audio(page)).sample;
      if (x && !frames.some((f) => f.wall === x.wall)) frames.push(x);
    }
    await page.getByTestId('play').click(); // pause
    frames.splice(0, 5); // start-up: the first frames follow the audio device starting
    const diffs = frames.map((f) => Math.abs(f.anim - f.audio));
    const sorted = [...diffs].sort((p, q) => p - q);
    const p95 = sorted[Math.floor(sorted.length * 0.95)];
    const first = frames[0];
    const last = frames[frames.length - 1];
    const audioSpan = last.audio - first.audio;
    const wallSpan = (last.wall - first.wall) / 1000;
    const animSpan = last.anim - first.anim;
    console.log(
      `A/V sync (${frames.length} frames over ${wallSpan.toFixed(2)} s): p95 |anim-audio| = ${(p95 * 1000).toFixed(1)} ms, ` +
        `max = ${(sorted[sorted.length - 1] * 1000).toFixed(1)} ms; audio ${audioSpan.toFixed(3)} s, anim ${animSpan.toFixed(3)} s ` +
        `(anim vs audio drift ${((animSpan - audioSpan) * 1000).toFixed(1)} ms; audio clock vs wall ${((audioSpan - wallSpan) * 1000).toFixed(1)} ms)`,
    );
    expect(frames.length).toBeGreaterThan(40);
    expect(p95).toBeLessThan(0.02);
    expect(Math.abs(animSpan - audioSpan)).toBeLessThan(0.02); // no drift between the clocks
    expect(audioSpan).toBeGreaterThan(5);
    const s1 = await state(page);
    expect(s1.time).toBeGreaterThan(8); // counts advanced with the audio (2 counts per second)
    // paused: the audio sits where the animation is
    await expect.poll(async () => (await audio(page)).paused).toBe(true);
  });

  test('trails cost almost nothing at 4x CPU throttle (200 performers)', async ({ page }) => {
    test.skip(test.info().project.name !== 'sync-desktop', 'CPU throttling is measured once, on desktop');
    await openProject(page, 'field', 'trails perf');
    await addPerformers(page, 100, 'trumpet');
    await addPerformers(page, 100, 'tuba');
    await page.getByTestId('fit').click();
    await page.getByTestId('tool-select').click();
    await page.getByTestId('set-add').click();
    await page.getByTestId('open-transform').click();
    await page.keyboard.press('Control+a');
    await page.getByTestId('rot-plus').click();
    await page.getByTestId('sheet-close').click();
    await page.getByTestId('set-chip').first().click();
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    const perf = () =>
      page.evaluate(() =>
        (
          window as unknown as { __compas: { perf(): { frames: number; p95Ms: number; avgMs: number } } }
        ).__compas.perf(),
      );
    const run = async (trails: boolean) => {
      await showOpts(page);
      await page.getByTestId('trails').setChecked(trails);
      await hideOpts(page);
      await perf();
      await page.getByTestId('play').click();
      await page.waitForTimeout(2500);
      const p = await perf();
      await page.getByTestId('play').click();
      await page.getByTestId('set-chip').first().click();
      return p;
    };
    const off = await run(false);
    const on = await run(true);
    console.log(
      `draw time at 4x throttle, 200 performers: p95 ${off.p95Ms.toFixed(2)} ms without trails, ${on.p95Ms.toFixed(2)} ms with (avg ${off.avgMs.toFixed(2)} / ${on.avgMs.toFixed(2)})`,
    );
    expect(on.frames).toBeGreaterThan(30);
    expect(on.p95Ms).toBeLessThan(off.p95Ms * 1.5 + 2);
  });
  test('pause and resume carry on from the same audio position; scrubbing while playing moves the audio', async ({
    page,
  }) => {
    await setup(page);
    await closeSheet(page);
    await page.getByTestId('play').click();
    await expect.poll(async () => (await audio(page)).running).toBe(true);
    await page.waitForTimeout(1200);
    await page.getByTestId('play').click(); // pause
    await expect.poll(async () => (await audio(page)).paused).toBe(true);
    const paused = await audio(page);
    // nothing replays and nothing seeks: the audio sits where it stopped and is ready to resume from there
    expect(paused.resumable).toBe(true);
    await page.waitForTimeout(300);
    expect((await audio(page)).currentTime).toBe(paused.currentTime);
    await page.getByTestId('play').click(); // resume
    await expect.poll(async () => (await audio(page)).running).toBe(true);
    const resumed = await audio(page);
    expect(resumed.currentTime).toBeGreaterThanOrEqual(paused.currentTime); // never jumps back
    expect(resumed.currentTime - paused.currentTime).toBeLessThan(0.25);
    await page.waitForTimeout(1500);
    const s = (await audio(page)).sample!;
    expect(Math.abs(s.anim - s.audio)).toBeLessThan(0.02);
    // a scrub while playing keeps playing from the new spot
    await page.evaluate(() =>
      (window as unknown as { __compas: { scrub(t: number): void } }).__compas.scrub(30),
    );
    await expect.poll(async () => (await audio(page)).currentTime).toBeGreaterThan(15);
    expect((await audio(page)).currentTime).toBeLessThan(16);
    expect((await state(page)).playing).toBe(true);
    await page.getByTestId('play').click(); // pause again
    await expect.poll(async () => (await audio(page)).paused).toBe(true);
    // a changed offset while paused moves the audio target: no stale resume
    await page.getByTestId('open-music').click();
    await page.getByTestId('offset-plus').click();
    await expect
      .poll(async () => (await audio(page)).currentTime)
      .toBeCloseTo((await state(page)).music.offset + (await state(page)).time * 0.5, 2);
  });
});
