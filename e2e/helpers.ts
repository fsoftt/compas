import { expect, type CDPSession, type Page } from '@playwright/test';

export type Pt = { x: number; y: number };
export interface State {
  rev: number;
  performers: { id: string; label: string }[];
  sets: {
    id: string;
    name: string;
    counts: number;
    hold?: number;
    positions: Record<string, Pt & { path?: string; ctrl?: Pt }>;
  }[];
  selection: string[];
  curSet: number;
  positions: Record<string, Pt>;
  save: string;
  time: number;
  total: number;
  playing: boolean;
  editable: boolean;
  anim: { setIndex: number; countInSet: number; onSet: boolean };
  animPositions: Record<string, Pt>;
  settings: Record<string, unknown>;
}
export type Hook = {
  worldToPage(x: number, y: number): Pt;
  pageToWorld(x: number, y: number): Pt;
  view(): { scale: number; ox: number; oy: number; rot: number };
  state(): State;
  select(ids: string[]): void;
  seek(t: number): void;
  ctrlHandles(): { id: string; pt: Pt }[];
  fps(): number;
};
type W = { __compas: Hook };

export const state = (page: Page) => page.evaluate(() => (window as unknown as W).__compas.state());
export const view = (page: Page) => page.evaluate(() => (window as unknown as W).__compas.view());
export const toPage = (page: Page, p: Pt) =>
  page.evaluate((q) => (window as unknown as W).__compas.worldToPage(q.x, q.y), p);
export const select = (page: Page, ids: string[]) =>
  page.evaluate((i) => (window as unknown as W).__compas.select(i), ids);
export const seek = (page: Page, t: number) =>
  page.evaluate((x) => (window as unknown as W).__compas.seek(x), t);
export const ctrlHandles = (page: Page) =>
  page.evaluate(() => (window as unknown as W).__compas.ctrlHandles());

export async function openProject(page: Page, type: 'street' | 'field' | 'stage', name = `M2 ${type}`) {
  await page.goto('/compas/app/');
  await page.evaluate(() => localStorage.setItem('compas.lang', 'es'));
  await page.reload();
  await page.getByTestId('new-project').click();
  await page.getByTestId('name-input').fill(name);
  await page.getByTestId(`venue-${type}`).click();
  await page.getByTestId('create-submit').click();
  await expect(page.getByTestId('venue-canvas')).toBeVisible();
  await page.waitForFunction(() => '__compas' in window);
}

export async function addPerformers(page: Page, n: number, instrument = 'trumpet', close = true) {
  if (!(await page.getByTestId('perf-instrument').isVisible()))
    await page.getByTestId('open-performers').click();
  const before = (await state(page)).performers.length;
  await page.getByTestId('perf-instrument').selectOption(instrument);
  await page.getByTestId('perf-count').fill(String(n));
  await page.getByTestId('perf-add').click();
  await expect.poll(async () => (await state(page)).performers.length).toBe(before + n);
  if (close) await page.getByTestId('sheet-close').click();
}

/** Moves the first performer to a far point in the current set (so there is a visible transition). */
export async function moveTo(page: Page, id: string, to: Pt) {
  const a = await toPage(page, (await state(page)).positions[id]);
  const b = await toPage(page, to);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 8 });
  await page.mouse.up();
}

export async function drag(page: Page, from: Pt, to: Pt, steps = 8) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps });
  await page.mouse.up();
}

export class Finger {
  constructor(
    private page: Page,
    private cdp: CDPSession,
  ) {}
  private send(type: string, pts: (Pt & { id?: number })[]) {
    return this.cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: pts.map((p, i) => ({ x: p.x, y: p.y, id: p.id ?? i, radiusX: 4, radiusY: 4, force: 1 })),
    });
  }
  async tap(p: Pt) {
    await this.send('touchStart', [p]);
    await this.page.waitForTimeout(30);
    await this.send('touchEnd', []);
    await this.page.waitForTimeout(60);
  }
  async drag(a: Pt, b: Pt, steps = 10) {
    await this.send('touchStart', [a]);
    for (let i = 1; i <= steps; i++) {
      await this.send('touchMove', [
        { x: a.x + ((b.x - a.x) * i) / steps, y: a.y + ((b.y - a.y) * i) / steps },
      ]);
      await this.page.waitForTimeout(16);
    }
    await this.send('touchEnd', []);
    await this.page.waitForTimeout(80);
  }
  /** Two fingers around c, spreading from r0 to r1. */
  async pinch(c: Pt, r0: number, r1: number, steps = 10) {
    const at = (r: number) => [
      { x: c.x - r, y: c.y, id: 0 },
      { x: c.x + r, y: c.y, id: 1 },
    ];
    await this.send('touchStart', at(r0));
    for (let i = 1; i <= steps; i++) {
      await this.send('touchMove', at(r0 + ((r1 - r0) * i) / steps));
      await this.page.waitForTimeout(16);
    }
    await this.send('touchEnd', []);
    await this.page.waitForTimeout(80);
  }
}
