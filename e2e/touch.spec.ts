import { expect, test, type CDPSession, type Page } from '@playwright/test';

// Real touch input through the DevTools protocol (the mouse-only tests cannot catch touch-only bugs).
type Pt = { x: number; y: number };
interface Hook {
  worldToPage(x: number, y: number): Pt;
  view(): { scale: number; ox: number; oy: number; rot: number };
  state(): State;
  shape(): { kind: string; pts: Pt[] } | null;
  select(ids: string[]): void;
}
interface State {
  performers: { id: string; label: string }[];
  positions: Record<string, Pt>;
  selection: string[];
}
type W = { __compas: Hook };
const state = (page: Page) => page.evaluate(() => (window as unknown as W).__compas.state());
const view = (page: Page) => page.evaluate(() => (window as unknown as W).__compas.view());
const shape = (page: Page) => page.evaluate(() => (window as unknown as W).__compas.shape());
const toPage = (page: Page, p: Pt) =>
  page.evaluate((q) => (window as unknown as W).__compas.worldToPage(q.x, q.y), p);

class Finger {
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
  async drag(a: Pt, b: Pt, steps = 10, holdMs = 0) {
    await this.send('touchStart', [a]);
    if (holdMs) await this.page.waitForTimeout(holdMs);
    for (let i = 1; i <= steps; i++) {
      await this.send('touchMove', [
        { x: a.x + ((b.x - a.x) * i) / steps, y: a.y + ((b.y - a.y) * i) / steps },
      ]);
      await this.page.waitForTimeout(16);
    }
    await this.send('touchEnd', []);
    await this.page.waitForTimeout(80);
  }
  /** Two fingers around c, spreading from r0 to r1, optionally travelling by d. */
  async pinch(c: Pt, r0: number, r1: number, d: Pt = { x: 0, y: 0 }, steps = 10) {
    const at = (r: number, k: number) => [
      { x: c.x - r + d.x * k, y: c.y + d.y * k, id: 0 },
      { x: c.x + r + d.x * k, y: c.y + d.y * k, id: 1 },
    ];
    await this.send('touchStart', at(r0, 0));
    for (let i = 1; i <= steps; i++) {
      await this.send('touchMove', at(r0 + ((r1 - r0) * i) / steps, i / steps));
      await this.page.waitForTimeout(16);
    }
    await this.send('touchEnd', []);
    await this.page.waitForTimeout(80);
  }
}

async function setup(page: Page) {
  await page.goto('/compas/app/');
  await page.evaluate(() => localStorage.setItem('compas.lang', 'es'));
  await page.reload();
  await page.getByTestId('new-project').click();
  await page.getByTestId('name-input').fill('Touch');
  await page.getByTestId('venue-field').click();
  await page.getByTestId('create-submit').click();
  await page.waitForFunction(() => '__compas' in window);
  for (const [n, inst] of [
    [8, 'trumpet'],
    [6, 'trombone'],
  ] as const) {
    await page.getByTestId('open-performers').click();
    await page.getByTestId('perf-instrument').selectOption(inst);
    await page.getByTestId('perf-count').fill(String(n));
    await page.getByTestId('perf-add').click();
    await page.getByTestId('sheet-close').click();
  }
  await expect.poll(async () => (await state(page)).performers.length).toBe(14);
  await page.getByTestId('fit').click(); // adding performers zooms in on them
  const cdp = await page.context().newCDPSession(page);
  return new Finger(page, cdp);
}

const centre = (pts: Pt[]) => ({
  x: pts.reduce((a, p) => a + p.x, 0) / pts.length,
  y: pts.reduce((a, p) => a + p.y, 0) / pts.length,
});

test.describe('real touch gestures', () => {
  test.skip(({ isMobile }) => !isMobile, 'touch only');

  test('tap selects, one finger drags a dot, tap on empty clears', async ({ page }) => {
    const f = await setup(page);
    const s0 = await state(page);
    const id = s0.performers[3].id;
    await f.tap(await toPage(page, { x: 5, y: 5 }));
    expect((await state(page)).selection).toEqual([]);
    const a = await toPage(page, s0.positions[id]);
    await f.tap(a);
    expect((await state(page)).selection).toEqual([id]);
    await f.drag(a, { x: a.x + 40, y: a.y + 30 });
    const s1 = await state(page);
    expect(
      Math.hypot(s1.positions[id].x - s0.positions[id].x, s1.positions[id].y - s0.positions[id].y),
    ).toBeGreaterThan(1);
    for (const p of s0.performers.filter((p) => p.id !== id))
      expect(s1.positions[p.id]).toEqual(s0.positions[p.id]);
    await page.getByTestId('undo').click();
    expect((await state(page)).positions[id]).toEqual(s0.positions[id]);
  });

  test('pinch zooms, two-finger drag pans, quick one-finger drag pans, long-press drag makes a marquee', async ({
    page,
  }) => {
    const f = await setup(page);
    const c = { x: 206, y: 357 };
    const v0 = await view(page);
    await f.pinch(c, 30, 90);
    const v1 = await view(page);
    expect(v1.scale / v0.scale).toBeGreaterThan(2.3);
    expect(v1.scale / v0.scale).toBeLessThan(3.7);
    await f.pinch(c, 90, 45);
    const v2 = await view(page);
    expect(v2.scale).toBeLessThan(v1.scale);
    await f.pinch(c, 40, 40, { x: 50, y: -40 });
    const v3 = await view(page);
    expect(v3.ox - v2.ox).toBeCloseTo(50, -1);
    expect(v3.oy - v2.oy).toBeCloseTo(-40, -1);
    expect(v3.scale).toBeCloseTo(v2.scale, 3);
    // quick one-finger drag on empty space pans and keeps the zoom
    await page.getByTestId('fit').click();
    await f.pinch(c, 30, 130);
    const v4 = await view(page);
    await f.drag({ x: 40, y: 600 }, { x: 100, y: 640 });
    const v5 = await view(page);
    expect(v5.ox - v4.ox).toBeCloseTo(60, -1);
    expect(v5.oy - v4.oy).toBeCloseTo(40, -1);
    // long-press then drag draws a marquee around the first cluster only
    const s = await state(page);
    const ids = s.performers.slice(0, 8).map((p) => p.id);
    const pts = await Promise.all(ids.map((i) => toPage(page, s.positions[i])));
    const x = pts.map((p) => p.x);
    const y = pts.map((p) => p.y);
    const a = { x: Math.min(...x) - 30, y: Math.min(...y) - 30 };
    const b = { x: Math.max(...x) + 30, y: Math.max(...y) + 30 };
    await f.drag(a, b, 12, 650);
    const sel = (await state(page)).selection;
    expect(sel).toHaveLength(8);
    expect(sel.sort()).toEqual([...ids].sort());
  });

  test('rotate and scale handles, group drag and shape control points by touch', async ({ page }) => {
    const f = await setup(page);
    const c = { x: 206, y: 357 };
    await f.pinch(c, 30, 130);
    const s0 = await state(page);
    const ids = s0.performers.slice(0, 8).map((p) => p.id);
    await page.evaluate((i) => (window as unknown as W).__compas.select(i), ids);
    const box = {
      minX: Math.min(...ids.map((i) => s0.positions[i].x)),
      maxX: Math.max(...ids.map((i) => s0.positions[i].x)),
      minY: Math.min(...ids.map((i) => s0.positions[i].y)),
      maxY: Math.max(...ids.map((i) => s0.positions[i].y)),
    };
    const v = await view(page);
    const rot = await toPage(page, { x: (box.minX + box.maxX) / 2, y: box.minY - 38 / v.scale });
    const c0 = { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 };
    await f.drag(rot, { x: rot.x + 70, y: rot.y + 20 });
    const s1 = await state(page);
    expect(s1.positions).not.toEqual(s0.positions);
    for (const i of ids) {
      const r0 = Math.hypot(s0.positions[i].x - c0.x, s0.positions[i].y - c0.y);
      const r1 = Math.hypot(s1.positions[i].x - c0.x, s1.positions[i].y - c0.y);
      expect(r1).toBeCloseTo(r0, 0);
    }
    // scale handle at the bottom-right corner of the new bounds
    const xs = ids.map((i) => s1.positions[i].x);
    const ys = ids.map((i) => s1.positions[i].y);
    const spread = (p: Record<string, Pt>) => {
      const a = ids.map((i) => p[i].x);
      const b = ids.map((i) => p[i].y);
      return Math.hypot(Math.max(...a) - Math.min(...a), Math.max(...b) - Math.min(...b));
    };
    const sc = await toPage(page, { x: Math.max(...xs) + 16 / v.scale, y: Math.max(...ys) + 16 / v.scale });
    await f.drag(sc, { x: sc.x + 40, y: sc.y + 40 });
    const s2 = await state(page);
    expect(Math.abs(spread(s2.positions) - spread(s1.positions))).toBeGreaterThan(0.5);
    // dragging one member moves the whole group by the same delta
    const g = await toPage(page, s2.positions[ids[0]]);
    await f.drag(g, { x: g.x + 30, y: g.y });
    const s3 = await state(page);
    const d = ids.map((i) => [s3.positions[i].x - s2.positions[i].x, s3.positions[i].y - s2.positions[i].y]);
    for (const q of d) {
      expect(q[0]).toBeCloseTo(d[0][0], 5);
      expect(q[1]).toBeCloseTo(d[0][1], 5);
    }
    expect(Math.abs(d[0][0]) + Math.abs(d[0][1])).toBeGreaterThan(0);
    // shape control point dragged by touch
    // back to the whole field, lifted above where the sheet will sit
    await page.getByTestId('fit').click();
    await f.pinch(c, 40, 40, { x: 0, y: -150 });
    await page.getByTestId('open-shapes').click();
    await page.getByTestId('shape-arc').click();
    const sh = (await shape(page))!;
    expect(sh.pts).toHaveLength(3);
    // the sheet covers the lower part of the canvas: grab a control point that is not under it
    const sheetTop = (await page.getByTestId('sheet').boundingBox())!.y;
    const pages = await Promise.all(sh.pts.map((p) => toPage(page, p)));
    const k = pages.findIndex((p) => p.y > 80 && p.y < sheetTop - 30 && p.x > 20 && p.x < 390);
    expect(k).toBeGreaterThanOrEqual(0);
    await f.drag(pages[k], { x: pages[k].x + 20, y: pages[k].y - 20 });
    const sh2 = (await shape(page))!;
    expect(Math.hypot(sh2.pts[k].x - sh.pts[k].x, sh2.pts[k].y - sh.pts[k].y)).toBeGreaterThan(0.3);
    sh.pts.forEach((p, i) => i !== k && expect(sh2.pts[i]).toEqual(p));
    await page.getByTestId('shape-apply').click();
    const s4 = await state(page);
    expect(s4.positions).not.toEqual(s3.positions);
    expect(centre(ids.map((i) => s4.positions[i]))).toBeDefined();
  });
});
