import { expect, test } from '@playwright/test';
import { state } from './helpers';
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
});
