import { expect, test } from '@playwright/test';
import { addPerformers, Finger, openProject, state } from './helpers';
import {
  audio,
  clicks,
  closeSheet,
  hideOpts,
  loadFixture,
  openMusic,
  tab,
  setup,
  showOpts,
  wave,
  waveReady,
  WAV,
  type W,
} from './music';

test.describe('music', () => {
  test('load audio: name, duration, size; waveform renders; unsupported file is rejected', async ({
    page,
  }) => {
    await openProject(page, 'street', 'M3 load');
    await openMusic(page);
    // not audio at all
    await page.getByTestId('music-file').setInputFiles({
      name: 'notes.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('hello'),
    });
    await expect(page.getByTestId('music-error')).toContainText('compatible');
    await expect(page.getByTestId('music-name')).toHaveCount(0);
    // looks like audio but cannot be decoded
    await page.getByTestId('music-file').setInputFiles({
      name: 'broken.mp3',
      mimeType: 'audio/mpeg',
      buffer: Buffer.alloc(2000, 7),
    });
    await expect(page.getByTestId('music-error')).toBeVisible();
    await expect(page.getByTestId('music-name')).toHaveCount(0);
    // the real thing
    await page.getByTestId('music-file').setInputFiles(WAV);
    await expect(page.getByTestId('music-name')).toHaveText('click-120.wav');
    await expect(page.getByTestId('music-duration')).toHaveText('0:20');
    await expect(page.getByTestId('music-size')).toContainText('KB');
    await expect(page.getByTestId('music-error')).toHaveCount(0);
    await waveReady(page);
    const w = (await wave(page))!;
    expect(w.duration).toBeCloseTo(20, 0);
    expect((await audio(page)).duration).toBeCloseTo(20, 0);
    // peaks reach the screen: more than a few columns carry sound
    expect(w.loud).toBeGreaterThan(20);
  });

  test('replace and remove audio', async ({ page }) => {
    await openProject(page, 'street', 'M3 replace');
    await loadFixture(page);
    await page.getByTestId('music-file').setInputFiles({
      name: 'second.wav',
      mimeType: 'audio/wav',
      buffer: (await import('node:fs')).readFileSync(WAV),
    });
    await expect(page.getByTestId('music-name')).toHaveText('second.wav');
    await page.getByTestId('music-remove').click();
    await page.getByTestId('music-remove-confirm').click();
    await expect(page.getByTestId('music-name')).toHaveCount(0);
    await expect.poll(async () => (await audio(page)).ready).toBe(false);
    expect((await state(page)).music).not.toHaveProperty('audioId');
  });

  test('tap tempo needs 4 taps and averages them; applying sets the tempo', async ({ page }) => {
    await openProject(page, 'street', 'M3 tap');
    await tab(page, 'tempo');
    await page.evaluate(() => {
      const w = window as unknown as { __t: number; __real: () => number };
      w.__real = performance.now.bind(performance);
      w.__t = 5000;
      performance.now = () => w.__t;
    });
    const tapAfter = async (gap: number) => {
      await page.getByTestId('music-tap').click();
      await page.evaluate((g) => ((window as unknown as { __t: number }).__t += g), gap);
    };
    for (let i = 0; i < 3; i++) await tapAfter(600);
    await expect(page.getByTestId('music-tap-apply')).toBeDisabled();
    await tapAfter(600);
    await expect(page.getByTestId('music-tap-result')).toContainText('100 BPM');
    await page.evaluate(() => {
      performance.now = (window as unknown as { __real: () => number }).__real;
    });
    await page.getByTestId('music-tap-apply').click();
    await expect(page.getByTestId('music-bpm')).toHaveValue('100');
    const s = await state(page);
    expect(s.music.segments[0].bpm).toBe(100);
    expect(s.settings.tempo).toBe(100);
  });

  test('tempo changes, meter, count unit; segments are listed and removable', async ({ page }) => {
    await openProject(page, 'street', 'M3 map');
    await tab(page, 'tempo');
    await page.getByTestId('change-measure').fill('3');
    await page.getByTestId('change-bpm').fill('60');
    await page.getByTestId('change-beats').fill('3');
    await page.getByTestId('music-add-change').click();
    await expect(page.getByTestId('segment')).toHaveCount(2);
    let s = await state(page);
    expect(s.music.segments[1]).toMatchObject({ startMeasure: 3, bpm: 60, beatsPerMeasure: 3 });
    await page.getByTestId('count-unit-half').click();
    s = await state(page);
    expect(s.music.countUnit).toBe(0.5);
    await page.getByTestId('segment-remove').click();
    await expect(page.getByTestId('segment')).toHaveCount(1);
    await page.getByTestId('count-unit-1').click();
    expect((await state(page)).music.countUnit).toBe(1);
  });

  test('sets show their measure; anchoring a set to a measure recomputes its counts', async ({ page }) => {
    await openProject(page, 'street', 'M3 anchor');
    await addPerformers(page, 2);
    await page.getByTestId('set-add').click();
    let s = await state(page);
    expect(s.sets[1].counts).toBe(16);
    expect(s.measureLabels).toEqual(['1', '5']); // 16 counts of 4/4
    await expect(page.getByTestId('set-chip').nth(1)).toContainText('c.5');
    await page.getByTestId('set-edit').click();
    await page.getByTestId('set-anchor-measure').fill('17');
    await page.getByTestId('set-anchor-apply').click();
    await expect.poll(async () => (await state(page)).sets[1].counts).toBe(64);
    s = await state(page);
    expect(s.measureLabels[1]).toBe('17');
    await expect(page.getByTestId('set-measure')).toContainText('17');
    // undo goes back
    await page.keyboard.press('Control+z');
    await expect.poll(async () => (await state(page)).sets[1].counts).toBe(16);
    // an impossible anchor (before the previous set) is refused with a message
    await page.getByTestId('set-anchor-measure').fill('1');
    await page.getByTestId('set-anchor-apply').click();
    await expect(page.getByTestId('set-anchor-error')).toBeVisible();
    expect((await state(page)).sets[1].counts).toBe(16);
    // half-beat counts: 8 counts per measure
    await page.getByTestId('set-edit').click(); // close the set panel (it covers the tools on a phone)
    await tab(page, 'tempo');
    await page.getByTestId('count-unit-half').click();
    await expect.poll(async () => (await state(page)).measureLabels[1]).toBe('3');
  });

  test('an anchored set keeps its measure when the tempo map or earlier sets change', async ({ page }) => {
    await openProject(page, 'street', 'M3 anchor persists');
    await addPerformers(page, 2);
    await page.getByTestId('set-add').click();
    await page.getByTestId('set-add').click();
    await page.getByTestId('set-chip').nth(1).click();
    await page.getByTestId('set-edit').click();
    await page.getByTestId('set-anchor-measure').fill('9');
    await page.getByTestId('set-anchor-apply').click();
    await expect(page.getByTestId('set-anchored')).toContainText('9');
    await page.getByTestId('set-edit').click();
    let s = await state(page);
    expect(s.sets[1]).toMatchObject({ counts: 32, anchorMeasure: 9 });
    expect(s.measureLabels).toEqual(['1', '9', '13']);
    // a 3/4 meter from measure 3: measure 9 now comes after 8 + 6 x 3 beats
    await tab(page, 'tempo');
    await page.getByTestId('change-measure').fill('3');
    await page.getByTestId('change-bpm').fill('120');
    await page.getByTestId('change-beats').fill('3');
    await page.getByTestId('music-add-change').click();
    await closeSheet(page);
    await expect.poll(async () => (await state(page)).sets[1].counts).toBe(26);
    s = await state(page);
    expect(s.measureLabels[1]).toBe('9');
    expect(s.sets[2].counts).toBe(16); // the next set is not anchored: it keeps its counts
    // a long hold on the first set pushes set 2 past measure 9: the anchor is kept and flagged
    await page.getByTestId('set-chip').first().click();
    await page.getByTestId('set-edit').click();
    await page.getByTestId('set-hold').fill('40');
    await page.getByTestId('set-hold').blur();
    await page.getByTestId('set-edit').click();
    await page.getByTestId('set-chip').nth(1).click();
    await page.getByTestId('set-edit').click();
    await expect(page.getByTestId('set-anchor-broken')).toBeVisible();
    expect((await state(page)).sets[1]).toMatchObject({ counts: 26, anchorMeasure: 9 });
    // releasing the anchor keeps the counts and drops the pin
    await page.getByTestId('set-anchor-release').click();
    await expect(page.getByTestId('set-anchored')).toHaveCount(0);
    await expect(page.getByTestId('set-anchor-broken')).toHaveCount(0);
    expect((await state(page)).sets[1].anchorMeasure).toBeUndefined();
  });

  test('playing from the very start with the waveform on screen raises no page errors', async ({ page }) => {
    // regression: the waveform's follow-the-playhead effect re-ran forever when the playhead sat at the clamped left edge
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await setup(page);
    await waveReady(page);
    await page.getByTestId('play').click();
    await expect.poll(async () => (await audio(page)).running).toBe(true);
    await page.waitForTimeout(1500);
    await page.getByTestId('play').click();
    expect(errors).toEqual([]);
  });

  test('the timeline shows measure numbers', async ({ page }) => {
    await openProject(page, 'street', 'M3 numbers');
    await addPerformers(page, 2);
    await page.getByTestId('set-add').click();
    await expect.poll(async () => page.getByTestId('measure-num').count()).toBeGreaterThan(1);
    await expect(page.getByTestId('measure-num').first()).toHaveText('1');
  });

  test('suggest tempo finds the click track tempo (suggestion only)', async ({ page }) => {
    await openProject(page, 'street', 'M3 suggest');
    await loadFixture(page);
    await tab(page, 'tempo');
    await page.getByTestId('music-suggest').click();
    await expect(page.getByTestId('music-suggestion')).toContainText('120', { timeout: 15000 });
    expect(Math.abs((await state(page)).music.segments[0].bpm - 120)).toBeLessThan(0.5);
    await page.getByTestId('music-suggest-apply').click();
    expect(Math.abs((await state(page)).music.segments[0].bpm - 120)).toBeLessThan(0.5);
  });

  test('offset: nudge, mark while playing, drag the measure-1 marker on the waveform', async ({
    page,
    isMobile,
  }) => {
    await setup(page);
    await waveReady(page);
    expect((await state(page)).music.offset).toBe(0);
    await page.getByTestId('offset-plus').click();
    await page.getByTestId('offset-plus').click();
    await page.getByTestId('offset-minus').click();
    expect((await state(page)).music.offset).toBeCloseTo(0.01, 6);
    await expect(page.getByTestId('offset-readout')).toHaveText('0.010 s');

    // play, mark the first downbeat of the click track (0.5 s) a moment after it passes
    await page.getByTestId('play').click();
    await expect.poll(async () => (await audio(page)).currentTime).toBeGreaterThan(1.1);
    const before = (await audio(page)).currentTime;
    await page.getByTestId('music-mark').click();
    const after = (await audio(page)).currentTime;
    await page.getByTestId('play').click(); // pause
    const off = (await state(page)).music.offset;
    expect(off).toBeGreaterThan(before - 0.15);
    expect(off).toBeLessThan(after + 0.05);

    // drag the marker to 2.0 s: by mouse on desktop, by real touch on a phone
    await waveReady(page);
    let w = (await wave(page))!;
    const toX = w.rect.x + (2 - w.t0) * w.pps;
    if (isMobile) {
      const f = new Finger(page, await page.context().newCDPSession(page));
      await f.drag(w.marker, { x: toX, y: w.marker.y }, 12);
    } else {
      await page.mouse.move(w.marker.x, w.marker.y);
      await page.mouse.down();
      await page.mouse.move(toX, w.marker.y, { steps: 10 });
      await page.mouse.up();
    }
    const dragged = (await state(page)).music.offset;
    expect(Math.abs(dragged - 2)).toBeLessThan(1.5 / w.pps + 0.02);
    w = (await wave(page))!;
    expect(Math.abs(w.marker.x - toX)).toBeLessThan(3);
  });

  test('scrubbing and tapping the waveform seek the audio', async ({ page }) => {
    await setup(page);
    await closeSheet(page);
    const sc = (await page.getByTestId('scrubber').boundingBox())!;
    await page.mouse.click(sc.x + sc.width / 2, sc.y + sc.height / 2);
    let s = await state(page);
    expect(s.time).toBeGreaterThan(15);
    expect(s.time).toBeLessThan(25);
    await expect
      .poll(async () => Math.abs((await audio(page)).currentTime - (await state(page)).time / 2))
      .toBeLessThan(0.02);
    // keyboard step moves the audio one count (0.5 s)
    await page.getByTestId('scrubber').focus();
    await page.keyboard.press('ArrowRight');
    await expect
      .poll(async () => Math.abs((await audio(page)).currentTime - (await state(page)).time / 2))
      .toBeLessThan(0.02);
    // tap the waveform
    await openMusic(page);
    const w = (await wave(page))!;
    await page.mouse.click(w.rect.x + (4 - w.t0) * w.pps, w.rect.y + w.rect.h / 2);
    await expect.poll(async () => (await audio(page)).currentTime).toBeCloseTo(4, 1);
    s = await state(page);
    expect(s.time).toBeCloseTo(8, 0);
  });

  test('metronome clicks stay on the beats of the music', async ({ page }) => {
    await setup(page, 16);
    await closeSheet(page);
    await showOpts(page);
    await page.getByTestId('metronome').check();
    await hideOpts(page);
    await page.getByTestId('play').click();
    await expect.poll(async () => (await state(page)).playing, { timeout: 15000 }).toBe(false);
    const c = await clicks(page);
    expect(c.ticks).toBe(16);
    expect(c.accents).toBe(4);
  });

  test('zoom and scroll the waveform; the playhead and grid are drawn', async ({ page }) => {
    await setup(page);
    await waveReady(page);
    const w0 = (await wave(page))!;
    await page.getByTestId('wave-zoom-in').click();
    await page.getByTestId('wave-zoom-in').click();
    const w1 = (await wave(page))!;
    expect(w1.pps).toBeGreaterThan(w0.pps * 2);
    await page.evaluate(() => (window as unknown as W).__compasWave!.pan(3));
    const w2 = (await wave(page))!;
    expect(w2.t0).toBeGreaterThan(w1.t0 + 2.9);
    await page.getByTestId('wave-zoom-fit').click();
    expect((await wave(page))!.pps).toBeCloseTo(w0.pps, 3);
  });

  test('reload keeps the audio, its peaks and the tempo map (OPFS)', async ({ page }) => {
    await setup(page);
    await tab(page, 'tempo');
    await page.getByTestId('music-bpm').fill('96');
    await page.getByTestId('music-bpm').blur();
    await tab(page, 'audio');
    await page.getByTestId('offset-plus').click();
    await expect.poll(async () => (await state(page)).save).toBe('saved');
    const name = await page.evaluate(async () => {
      const root = await navigator.storage.getDirectory();
      const dir = await root.getDirectoryHandle('compas-files');
      const names: string[] = [];
      for await (const k of (dir as unknown as { keys(): AsyncIterable<string> }).keys()) names.push(k);
      return names;
    });
    expect(name.some((n) => n.startsWith('audio-'))).toBe(true);
    await page.reload();
    await page.waitForFunction(() => '__compas' in window);
    await expect.poll(async () => (await audio(page)).ready, { timeout: 15000 }).toBe(true);
    await expect.poll(async () => (await audio(page)).peaks?.levels).toBe(5);
    const s = await state(page);
    expect(s.music.segments[0].bpm).toBe(96);
    expect(s.music.offset).toBeCloseTo(0.01, 6);
    expect(s.music.audio?.name).toBe('click-120.wav');
    await openMusic(page);
    await expect(page.getByTestId('music-name')).toHaveText('click-120.wav');
    await waveReady(page);
    expect((await audio(page)).duration).toBeCloseTo(20, 0);
  });

  test('deleting a project deletes its audio and cached peaks', async ({ page }) => {
    await setup(page);
    await expect.poll(async () => (await state(page)).save).toBe('saved');
    const files = () =>
      page.evaluate(async () => {
        const root = await navigator.storage.getDirectory();
        const dir = await root.getDirectoryHandle('compas-files', { create: true });
        const names: string[] = [];
        for await (const k of (dir as unknown as { keys(): AsyncIterable<string> }).keys()) names.push(k);
        const peaks = await new Promise<number>((res) => {
          const rq = indexedDB.open('compas');
          rq.onsuccess = () => {
            const tx = rq.result.transaction('peaks', 'readonly');
            const c = tx.objectStore('peaks').count();
            c.onsuccess = () => res(c.result);
          };
        });
        return { names, peaks };
      });
    const before = await files();
    expect(before.names.length).toBe(1);
    expect(before.peaks).toBe(1);
    await page.getByTestId('back').click();
    await page.getByTestId('project-menu').first().click();
    await page.getByTestId('delete').click();
    await page.getByTestId('confirm-delete').click();
    await expect(page.getByTestId('empty')).toBeVisible();
    const after = await files();
    expect(after.names).toEqual([]);
    expect(after.peaks).toBe(0);
  });
});

test.describe('real touch (mobile)', () => {
  test.skip(({ isMobile }) => !isMobile, 'touch only');

  test('waveform: scroll by dragging, pinch to zoom, tap seeks, all with real touch', async ({ page }) => {
    await setup(page);
    await waveReady(page);
    const f = new Finger(page, await page.context().newCDPSession(page));
    await page.getByTestId('wave-zoom-in').click();
    await page.getByTestId('wave-zoom-in').click();
    let w = (await wave(page))!;
    const y = w.rect.y + w.rect.h * 0.6;
    const t0 = w.t0;
    // drag left by 120 px: the view moves later in time by 120 / pps
    await f.drag({ x: w.rect.x + 200, y }, { x: w.rect.x + 80, y }, 10);
    w = (await wave(page))!;
    expect(w.t0).toBeGreaterThan(t0 + 100 / w.pps);
    // pinch out zooms in
    const pps = w.pps;
    await f.pinch({ x: w.rect.x + w.rect.w / 2, y }, 30, 90);
    w = (await wave(page))!;
    expect(w.pps).toBeGreaterThan(pps * 1.5);
    // a tap seeks to that time
    await f.tap({ x: w.rect.x + 150, y });
    const s = await state(page);
    expect(s.time).toBeGreaterThan(0);
    const expectedSec = w.t0 + 150 / w.pps;
    await expect.poll(async () => Math.abs((await audio(page)).currentTime - expectedSec)).toBeLessThan(0.05);
  });
});
