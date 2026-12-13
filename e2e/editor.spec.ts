import { expect, test, type Page } from '@playwright/test';

type Pt = { x: number; y: number };
interface State {
  rev: number;
  performers: { id: string; label: string }[];
  sets: { id: string; name: string; counts: number; positions: Record<string, Pt> }[];
  selection: string[];
  curSet: number;
  positions: Record<string, Pt>;
  save: string;
  rotated: boolean;
}

const state = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as { __compas: { state(): unknown } }).__compas.state(),
  ) as Promise<State>;
const toPage = (page: Page, p: Pt) =>
  page.evaluate(
    (q) =>
      (window as unknown as { __compas: { worldToPage(x: number, y: number): Pt } }).__compas.worldToPage(
        q.x,
        q.y,
      ),
    p,
  );
const toWorld = (page: Page, p: Pt) =>
  page.evaluate(
    (q) =>
      (window as unknown as { __compas: { pageToWorld(x: number, y: number): Pt } }).__compas.pageToWorld(
        q.x,
        q.y,
      ),
    p,
  );

async function openProject(page: Page, type: 'street' | 'field' | 'stage') {
  await page.goto('/compas/app/');
  await page.evaluate(() => localStorage.setItem('compas.lang', 'es'));
  await page.reload();
  await page.getByTestId('new-project').click();
  await page.getByTestId('name-input').fill(`Ed ${type}`);
  await page.getByTestId(`venue-${type}`).click();
  await page.getByTestId('create-submit').click();
  await expect(page.getByTestId('venue-canvas')).toBeVisible();
  await page.waitForFunction(() => '__compas' in window);
}

async function addPerformers(page: Page, n: number, instrument = 'trumpet') {
  await page.getByTestId('open-performers').click();
  await page.getByTestId('perf-instrument').selectOption(instrument);
  await page.getByTestId('perf-count').fill(String(n));
  await page.getByTestId('perf-add').click();
  await expect.poll(async () => (await state(page)).performers.length).toBeGreaterThanOrEqual(n);
  await page.getByTestId('sheet-close').click();
}

async function drag(page: Page, from: Pt, to: Pt, steps = 8) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps });
  await page.mouse.up();
}

for (const type of ['stage', 'field'] as const) {
  test.describe(`editor ${type}`, () => {
    test.beforeEach(async ({ page }) => openProject(page, type));

    test('adds performers with labels, colors and a list with search', async ({ page }) => {
      await addPerformers(page, 6);
      let s = await state(page);
      expect(s.performers.map((p) => p.label)).toEqual(['T1', 'T2', 'T3', 'T4', 'T5', 'T6']);
      // positioned in every set, no overlap
      const pts = Object.values(s.positions);
      expect(pts).toHaveLength(6);
      for (let i = 0; i < pts.length; i++)
        for (let j = i + 1; j < pts.length; j++)
          expect(Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y)).toBeGreaterThanOrEqual(1.5);
      await addPerformers(page, 3, 'tuba');
      s = await state(page);
      expect(s.performers.slice(6).map((p) => p.label)).toEqual(['TU1', 'TU2', 'TU3']);
      await page.getByTestId('open-performers').click();
      await expect(page.getByTestId('perf-item')).toHaveCount(9);
      await page.getByTestId('perf-search').fill('TU2');
      await expect(page.getByTestId('perf-item')).toHaveCount(1);
      await page.getByTestId('perf-item').click();
      await page.getByTestId('perf-label').fill('X9');
      await page.getByTestId('perf-label').blur();
      await expect.poll(async () => (await state(page)).performers.some((p) => p.label === 'X9')).toBe(true);
      await page.getByTestId('perf-delete').click();
      await expect.poll(async () => (await state(page)).performers.length).toBe(8);
    });

    test('drags a dot, snapped to the grid, with undo and redo', async ({ page }) => {
      await addPerformers(page, 4);
      await page.getByTestId('tool-select').click();
      const s0 = await state(page);
      const id = s0.performers[0].id;
      const a = s0.positions[id];
      const from = await toPage(page, a);
      // new performers start selected as a group; clear it to drag a single dot
      await page.keyboard.press('Escape');
      expect((await state(page)).selection).toEqual([]);
      await drag(page, from, { x: from.x + 70, y: from.y + 40 });
      const s1 = await state(page);
      const b = s1.positions[id];
      expect(b).not.toEqual(a);
      expect(Number.isInteger(b.x) && Number.isInteger(b.y)).toBe(true);
      expect(s1.selection).toEqual([id]);
      // other performers untouched
      expect(s1.positions[s0.performers[1].id]).toEqual(s0.positions[s0.performers[1].id]);
      await page.getByTestId('undo').click();
      expect((await state(page)).positions[id]).toEqual(a);
      await page.getByTestId('redo').click();
      expect((await state(page)).positions[id]).toEqual(b);
      // coordinates readout for a single selection
      await expect(page.getByTestId('coords')).toBeVisible();
    });

    test('keyboard: undo/redo shortcuts and arrow nudge', async ({ page, isMobile }) => {
      test.skip(!!isMobile, 'keyboard shortcuts');
      await addPerformers(page, 2);
      const s0 = await state(page);
      const id = s0.performers[0].id;
      const p = await toPage(page, s0.positions[id]);
      await page.mouse.click(p.x, p.y);
      expect((await state(page)).selection).toEqual([id]);
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('Shift+ArrowDown');
      const s1 = await state(page);
      expect(s1.positions[id].x).toBeCloseTo(s0.positions[id].x + 1);
      expect(s1.positions[id].y).toBeCloseTo(s0.positions[id].y + 4);
      await page.keyboard.press('Control+z');
      expect((await state(page)).positions[id]).toEqual(s0.positions[id]);
      await page.keyboard.press('Control+Shift+z');
      expect((await state(page)).positions[id].x).toBeCloseTo(s0.positions[id].x + 1);
      await page.keyboard.press('Control+z');
      await page.keyboard.press('Control+y');
      expect((await state(page)).positions[id].x).toBeCloseTo(s0.positions[id].x + 1);
    });

    test('marquee selects a group and dragging moves it', async ({ page }) => {
      await addPerformers(page, 6);
      await page.getByTestId('tool-select').click();
      const s0 = await state(page);
      const pts = Object.values(s0.positions);
      const minX = Math.min(...pts.map((p) => p.x));
      const maxX = Math.max(...pts.map((p) => p.x));
      const minY = Math.min(...pts.map((p) => p.y));
      const maxY = Math.max(...pts.map((p) => p.y));
      const a = await toPage(page, { x: minX - 3, y: minY - 3 });
      const b = await toPage(page, { x: maxX + 3, y: maxY + 3 });
      await drag(page, a, b);
      expect((await state(page)).selection).toHaveLength(6);
      const first = s0.performers[0].id;
      const from = await toPage(page, s0.positions[first]);
      await drag(page, from, { x: from.x + 60, y: from.y + 30 });
      const s1 = await state(page);
      const d = {
        x: s1.positions[first].x - s0.positions[first].x,
        y: s1.positions[first].y - s0.positions[first].y,
      };
      expect(Math.abs(d.x) + Math.abs(d.y)).toBeGreaterThan(0);
      for (const p of s0.performers) {
        expect(s1.positions[p.id].x - s0.positions[p.id].x).toBeCloseTo(d.x);
        expect(s1.positions[p.id].y - s0.positions[p.id].y).toBeCloseTo(d.y);
      }
      // tapping empty space clears the selection
      const empty = await toPage(page, { x: (minX + maxX) / 2, y: minY - 6 });
      await page.mouse.click(empty.x, empty.y);
      expect((await state(page)).selection).toHaveLength(0);
    });

    test('transform buttons: rotate, flip, align, distribute', async ({ page }) => {
      await addPerformers(page, 5);
      await page.getByTestId('tool-select').click();
      const s0 = await state(page);
      const pts = Object.values(s0.positions);
      const a = await toPage(page, {
        x: Math.min(...pts.map((p) => p.x)) - 3,
        y: Math.min(...pts.map((p) => p.y)) - 3,
      });
      const b = await toPage(page, {
        x: Math.max(...pts.map((p) => p.x)) + 3,
        y: Math.max(...pts.map((p) => p.y)) + 3,
      });
      await drag(page, a, b);
      expect((await state(page)).selection).toHaveLength(5);
      await page.getByTestId('open-transform').click();
      await page.getByTestId('align-left').click();
      let s = await state(page);
      const xs = Object.values(s.positions).map((p) => p.x);
      expect(new Set(xs.map((x) => x.toFixed(6))).size).toBe(1);
      await page.getByTestId('dist-v').click();
      s = await state(page);
      const ys = Object.values(s.positions)
        .map((p) => p.y)
        .sort((p, q) => p - q);
      const gap = ys[1] - ys[0];
      for (let i = 2; i < ys.length; i++) expect(ys[i] - ys[i - 1]).toBeCloseTo(gap);
      const before = s.positions;
      await page.getByTestId('rot-plus').click();
      s = await state(page);
      expect(s.positions).not.toEqual(before);
      await page.getByTestId('rot-minus').click();
      s = await state(page);
      for (const id of Object.keys(before)) {
        expect(s.positions[id].x).toBeCloseTo(before[id].x, 5);
        expect(s.positions[id].y).toBeCloseTo(before[id].y, 5);
      }
    });

    test('applies circle and line shapes to the selection', async ({ page }) => {
      await addPerformers(page, 8);
      await page.getByTestId('tool-select').click();
      const s0 = await state(page);
      const pts = Object.values(s0.positions);
      const a = await toPage(page, {
        x: Math.min(...pts.map((p) => p.x)) - 3,
        y: Math.min(...pts.map((p) => p.y)) - 3,
      });
      const b = await toPage(page, {
        x: Math.max(...pts.map((p) => p.x)) + 3,
        y: Math.max(...pts.map((p) => p.y)) + 3,
      });
      await drag(page, a, b);
      // exact geometry: grid snap off
      await page.getByTestId('open-view').click();
      await page.getByTestId('snap-off').click();
      await page.getByTestId('sheet-close').click();
      await page.getByTestId('open-shapes').click();
      await page.getByTestId('shape-circle').click();
      await page.getByTestId('shape-apply').click();
      let s = await state(page);
      let p = Object.values(s.positions);
      const cx = p.reduce((q, r) => q + r.x, 0) / p.length;
      const cy = p.reduce((q, r) => q + r.y, 0) / p.length;
      const radii = p.map((r) => Math.hypot(r.x - cx, r.y - cy));
      for (const r of radii) expect(r).toBeCloseTo(radii[0], 4);
      expect(radii[0]).toBeGreaterThan(2);
      // line
      await page.getByTestId('open-shapes').click();
      await page.getByTestId('shape-line').click();
      await page.getByTestId('shape-apply').click();
      s = await state(page);
      p = Object.values(s.positions);
      for (const r of p) expect(r.y).toBeCloseTo(p[0].y, 5);
      const xs = p.map((r) => r.x).sort((q, r) => q - r);
      for (let i = 2; i < xs.length; i++) expect(xs[i] - xs[i - 1]).toBeCloseTo(xs[1] - xs[0], 4);
      await page.getByTestId('undo').click();
      p = Object.values((await state(page)).positions);
      expect(new Set(p.map((r) => r.y.toFixed(3))).size).toBeGreaterThan(1);
    });

    test('shape results land on the grid when snap is on', async ({ page }) => {
      await addPerformers(page, 7);
      await page.getByTestId('open-shapes').click();
      await page.getByTestId('shape-circle').click();
      await page.getByTestId('shape-apply').click();
      const p = Object.values((await state(page)).positions);
      expect(p).toHaveLength(7);
      for (const q of p) expect(Number.isInteger(q.x) && Number.isInteger(q.y)).toBe(true);
    });

    test('sets: add, counts, rename, reorder, delete with confirm; ghost toggles', async ({ page }) => {
      await addPerformers(page, 3);
      await expect(page.getByTestId('set-chip')).toHaveCount(1);
      await page.getByTestId('set-add').click();
      await expect(page.getByTestId('set-chip')).toHaveCount(2);
      let s = await state(page);
      expect(s.curSet).toBe(1);
      expect(s.sets[1].positions).toEqual(s.sets[0].positions);
      await page.getByTestId('set-edit').click();
      await page.getByTestId('set-counts').fill('24');
      await page.getByTestId('set-counts').blur();
      await page.getByTestId('set-name').fill('Final');
      await page.getByTestId('set-name').blur();
      s = await state(page);
      expect(s.sets[1]).toMatchObject({ counts: 24, name: 'Final' });
      await page.getByTestId('set-left').click();
      s = await state(page);
      expect(s.sets.map((x) => x.name)[0]).toBe('Final');
      expect(s.curSet).toBe(0);
      await page.getByTestId('set-duplicate').click();
      await expect(page.getByTestId('set-chip')).toHaveCount(3);
      await page.getByTestId('set-delete').click();
      await expect(page.getByTestId('set-chip')).toHaveCount(3);
      await page.getByTestId('set-delete-confirm').click();
      await expect(page.getByTestId('set-chip')).toHaveCount(2);
      await page.getByTestId('undo').click();
      await expect(page.getByTestId('set-chip')).toHaveCount(3);
    });

    test('changes persist across reload (autosave)', async ({ page }) => {
      await addPerformers(page, 5);
      await page.getByTestId('set-add').click();
      await expect.poll(async () => (await state(page)).save).toBe('saved');
      const before = await state(page);
      await page.reload();
      await page.waitForFunction(() => '__compas' in window);
      await expect.poll(async () => (await state(page)).performers.length).toBe(5);
      const after = await state(page);
      expect(after.sets).toHaveLength(2);
      expect(after.sets[0].positions).toEqual(before.sets[0].positions);
    });
  });
}

test.describe('portrait phone', () => {
  test('field is rotated to fill a portrait screen and pointer math follows', async ({ page, isMobile }) => {
    await openProject(page, 'field');
    const s = await state(page);
    expect(s.rotated).toBe(!!isMobile);
    await addPerformers(page, 4);
    await page.getByTestId('tool-select').click();
    const s0 = await state(page);
    const id = s0.performers[0].id;
    const from = await toPage(page, s0.positions[id]);
    // world point under the cursor round-trips
    const w = await toWorld(page, from);
    expect(w.x).toBeCloseTo(s0.positions[id].x, 3);
    expect(w.y).toBeCloseTo(s0.positions[id].y, 3);
    await drag(page, from, { x: from.x, y: from.y + 40 });
    const s1 = await state(page);
    const dx = s1.positions[id].x - s0.positions[id].x;
    const dy = s1.positions[id].y - s0.positions[id].y;
    if (isMobile) {
      // screen-down is world +x in the rotated view
      expect(dx).toBeGreaterThan(1);
      expect(Math.abs(dy)).toBeLessThan(1);
    } else {
      expect(dy).toBeGreaterThan(1);
      expect(Math.abs(dx)).toBeLessThan(1);
    }
    // "never" turns it off
    await page.getByTestId('open-view').click();
    await page.getByTestId('view-rotate-never').click();
    await expect.poll(async () => (await state(page)).rotated).toBe(false);
    await page.getByTestId('view-rotate-always').click();
    await expect.poll(async () => (await state(page)).rotated).toBe(true);
  });

  test('street parade shows the block area, long axis vertical on portrait', async ({ page, isMobile }) => {
    await openProject(page, 'street');
    const s = await state(page);
    expect(s.rotated).toBe(!!isMobile);
    await addPerformers(page, 6);
    const st = await state(page);
    for (const p of Object.values(st.positions)) {
      const c = await toPage(page, p);
      const box = (await page.getByTestId('venue-canvas').boundingBox())!;
      expect(c.x).toBeGreaterThan(box.x);
      expect(c.x).toBeLessThan(box.x + box.width);
      expect(c.y).toBeGreaterThan(box.y);
      expect(c.y).toBeLessThan(box.y + box.height);
    }
  });
});

test.describe('regressions', () => {
  test('Escape closes any sheet', async ({ page, isMobile }) => {
    test.skip(!!isMobile, 'keyboard');
    await openProject(page, 'field');
    for (const sheet of ['performers', 'transform', 'shapes', 'view']) {
      await page.getByTestId(`open-${sheet}`).click();
      await expect(page.getByTestId('sheet')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('sheet')).toHaveCount(0);
    }
  });

  test('the current set stays visible in the strip when there are many', async ({ page }) => {
    await openProject(page, 'field');
    await addPerformers(page, 3);
    for (let i = 0; i < 11; i++) await page.getByTestId('set-add').click();
    const visible = () =>
      page.evaluate(() => {
        const c = document.querySelector('[data-testid=set-chip][aria-selected=true]')!;
        const r = c.getBoundingClientRect();
        const p = c.parentElement!.getBoundingClientRect();
        return (
          r.left >= p.left - 2 && r.right <= p.right + 2 && r.top >= p.top - 2 && r.bottom <= p.bottom + 2
        );
      });
    await expect.poll(visible).toBe(true);
    await page.getByTestId('set-chip').first().click();
    await expect.poll(visible).toBe(true);
  });

  test('field readout is in Spanish grammar and end zones read as the goal line', async ({ page }) => {
    await openProject(page, 'field');
    await addPerformers(page, 1);
    const s = await state(page);
    const id = s.performers[0].id;
    await page.getByTestId('tool-select').click();
    await page.getByTestId('fit').click(); // adding performers zooms in on them; the targets are far away
    for (const [wx, wy, a, b] of [
      [72, 53.333, 'Sobre la yarda 35, lado 1', '0.3 pasos detrás del hash frontal'],
      [8, 30, '8 pasos fuera de la línea de gol, lado 1', '2 pasos detrás del hash trasero'],
    ] as const) {
      const cur = await state(page);
      const from = await toPage(page, cur.positions[id]);
      await page.mouse.click(from.x, from.y);
      await drag(page, from, await toPage(page, { x: wx, y: wy }));
      await expect(page.getByTestId('info')).toContainText(a);
      await expect(page.getByTestId('info')).toContainText(b);
    }
  });

  test('shift/ctrl-click toggles dots of a small selection even next to the handles', async ({
    page,
    isMobile,
  }) => {
    test.skip(!!isMobile, 'modifier keys');
    await openProject(page, 'field');
    await addPerformers(page, 6);
    await page.getByTestId('tool-select').click();
    const s = await state(page);
    const [a, b] = [s.performers[1].id, s.performers[4].id];
    await page.mouse.click(...(Object.values(await toPage(page, { x: 3, y: 3 })) as [number, number]));
    const pa = await toPage(page, s.positions[a]);
    const pb = await toPage(page, s.positions[b]);
    await page.mouse.click(pa.x, pa.y);
    await page.keyboard.down('Shift');
    await page.mouse.click(pb.x, pb.y);
    await page.keyboard.up('Shift');
    expect((await state(page)).selection.sort()).toEqual([a, b].sort());
    await page.keyboard.down('Control');
    await page.mouse.click(pb.x, pb.y);
    await page.keyboard.up('Control');
    expect((await state(page)).selection).toEqual([a]);
  });

  test('undo and redo jump to the set that changed', async ({ page }) => {
    await openProject(page, 'field');
    await addPerformers(page, 3);
    await page.getByTestId('set-add').click();
    await page.getByTestId('set-add').click();
    await page.getByTestId('tool-select').click();
    const s = await state(page);
    const id = s.performers[0].id;
    const from = await toPage(page, s.positions[id]);
    await page.mouse.click(from.x, from.y);
    await drag(page, from, { x: from.x + 60, y: from.y + 30 });
    expect((await state(page)).curSet).toBe(2);
    await page.getByTestId('set-chip').first().click();
    await page.getByTestId('undo').click();
    const u = await state(page);
    expect(u.curSet).toBe(2);
    expect(u.positions[id]).toEqual(s.positions[id]);
    await page.getByTestId('set-chip').first().click();
    await page.getByTestId('redo').click();
    expect((await state(page)).curSet).toBe(2);
  });

  test('the editor has no bottom navigation (more room on a phone)', async ({ page }) => {
    await openProject(page, 'street');
    await expect(page.getByTestId('nav-home')).toHaveCount(0);
  });
});
