import { expect, type Page } from '@playwright/test';
import { addPerformers, openProject } from './helpers';

// Shared by the M3 specs. A 20 s, 120 BPM click track (scripts/make-fixtures.mjs) stands in for a song.
export const WAV = 'e2e/fixtures/click-120.wav';

export interface WaveInfo {
  t0: number;
  pps: number;
  width: number;
  rect: { x: number; y: number; w: number; h: number };
  marker: { x: number; y: number };
  offset: number;
  loud: number;
  duration: number;
  playheadX: number;
}
export interface AudioInfo {
  loaded: boolean;
  ready: boolean;
  duration: number;
  currentTime: number;
  running: boolean;
  paused: boolean;
  failed: boolean;
  rate: number;
  preservesPitch: boolean;
  ctxState: string;
  resumable: boolean;
  wall: number;
  animSec: number;
  sample: { wall: number; audio: number; anim: number } | null;
  time: number;
  peaks: { levels: number; duration: number } | null | undefined;
}
export type W = {
  __compas: { audio(): AudioInfo; clicks(): { ticks: number; accents: number } };
  __compasWave?: { info(): WaveInfo; zoom(f: number): void; pan(s: number): void };
};
export const audio = (page: Page) => page.evaluate(() => (window as unknown as W).__compas.audio());
export const wave = (page: Page) =>
  page.evaluate(() => (window as unknown as W).__compasWave?.info() ?? null) as Promise<WaveInfo | null>;
export const clicks = (page: Page) => page.evaluate(() => (window as unknown as W).__compas.clicks());

export async function openMusic(page: Page) {
  if (!(await page.getByTestId('music-sheet').isVisible())) await page.getByTestId('open-music').click();
  await expect(page.getByTestId('music-sheet')).toBeVisible();
}
export async function closeSheet(page: Page) {
  if (await page.getByTestId('sheet').isVisible()) await page.getByTestId('sheet-close').click();
}
export async function setCounts(page: Page, n: number) {
  if (!(await page.getByTestId('set-panel').isVisible())) await page.getByTestId('set-edit').click();
  await page.getByTestId('set-counts').fill(String(n));
  await page.getByTestId('set-counts').blur();
  await page.getByTestId('set-edit').click();
}
export async function loadFixture(page: Page) {
  await openMusic(page);
  await page.getByTestId('music-file').setInputFiles(WAV);
  await expect(page.getByTestId('music-name')).toHaveText('click-120.wav');
  await expect.poll(async () => (await audio(page)).peaks?.levels, { timeout: 15000 }).toBe(5);
}
/** Project with two performers and two sets (set 2 is `counts` counts away) and the click track loaded. */
export async function setup(page: Page, counts = 40) {
  await openProject(page, 'street', 'M3');
  await addPerformers(page, 2);
  await page.getByTestId('set-add').click();
  await setCounts(page, counts);
  await loadFixture(page);
}
export async function showOpts(page: Page) {
  if (!(await page.getByTestId('speed').isVisible())) await page.getByTestId('anim-options').click();
}
export async function hideOpts(page: Page) {
  if ((await page.getByTestId('anim-options').isVisible()) && (await page.getByTestId('speed').isVisible()))
    await page.getByTestId('anim-options').click();
}
export async function waveReady(page: Page) {
  await expect.poll(async () => (await wave(page))?.loud ?? 0, { timeout: 10000 }).toBeGreaterThan(20);
}
/** Open the music sheet on a tab (audio | tempo | settings). */
export async function tab(page: Page, name: 'audio' | 'tempo' | 'settings') {
  await openMusic(page);
  await page.getByTestId(`music-tab-${name}`).click();
}
