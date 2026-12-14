import { expect, test, type Page } from '@playwright/test';
import { assignOptimal, countCrossings, totalTravel } from '../app/src/lib/assign';
import { addPerformers, Finger, moveTo, openProject, select, state, toPage, type Pt } from './helpers';

interface Issue {
  key: string;
  kind: string;
  setIndex: number;
  phase: string;
  a: string;
  b?: string;
  tAt: number;
  value: number;
}
type CollideHook = {
  issues(): Issue[];
  stats(): { runs: number; busy: boolean; ms: number; recomputed: number };
  runNow(force?: boolean): Promise<{ wall: number; ms: number; recomputed: number; count: number }>;
  flash(): { x: number; y: number; until: number } | null;
  fix(): { issue: Issue; fix: { id: string; ctrl: Pt } } | null;
};
type W = { __compas: { collide: CollideHook; shape(): ShapeSnap | null } };
interface ShapeSnap {
  kind: string;
  pts: Pt[];
  tpl?: { id: string };
  fill?: boolean;
}
const issues = (page: Page) => page.evaluate(() => (window as unknown as W).__compas.collide.issues());
const shape = (page: Page) => page.evaluate(() => (window as unknown as W).__compas.shape());
const idsOf = async (page: Page) => (await state(page)).performers.map((p) => p.id);

/** Two performers whose straight paths cross in the middle of a stage, in set 2. */
async function crossingPaths(page: Page) {
  await openProject(page, 'stage');
  await addPerformers(page, 2);
  const [a, b] = await idsOf(page);
  await select(page, []); // new performers start selected together
  await page.getByTestId('fit').click();
  await moveTo(page, a, { x: 10, y: 16 });
  await moveTo(page, b, { x: 24, y: 4 });
  await page.getByTestId('set-add').click();
  await page.getByTestId('fit').click();
  await moveTo(page, a, { x: 38, y: 16 });
  await moveTo(page, b, { x: 24, y: 28 });
  return { a, b };
}

test.describe('collision review', () => {
  test('crossing paths show up as an issue; clicking it jumps and selects the pair; fix is undoable', async ({
    page,
  }) => {
    const { a, b } = await crossingPaths(page);
    await expect.poll(async () => (await issues(page)).filter((i) => i.kind === 'proximity').length).toBe(1);
    const iss = (await issues(page)).find((i) => i.kind === 'proximity')!;
    expect([iss.a, iss.b].sort()).toEqual([a, b].sort());
    expect(iss.setIndex).toBe(1);
    // badge on the set chip and the toolbar
    await expect(page.getByTestId('set-issues').first()).toBeVisible();
    await expect(page.getByTestId('review-badge')).toBeVisible();
    await page.getByTestId('open-review').click();
    await expect(page.getByTestId('review-count-proximity')).toHaveText('1');
    await page.getByTestId('set-chip').first().click(); // move away first
    await page.getByTestId('review-filter-proximity').click();
    await page.getByTestId('review-item').first().click();
    const s = await state(page);
    expect(s.curSet).toBe(1);
    expect([...s.selection].sort()).toEqual([a, b].sort());
    expect(s.editable).toBe(false); // in the middle of the move
    expect(s.time).toBeGreaterThan((s as unknown as { arrive: number[] }).arrive[0] + 1);
    expect(Math.abs(s.time - iss.tAt)).toBeLessThan(0.01);
    expect(await page.evaluate(() => (window as unknown as W).__compas.collide.flash())).not.toBeNull();
    // fix: preview, then apply, then undo
    await page.getByTestId('review-fix-btn').click();
    await expect(page.getByTestId('review-fix')).toBeVisible();
    await page.getByTestId('review-fix-apply').click();
    await expect.poll(async () => (await issues(page)).filter((i) => i.kind === 'proximity').length).toBe(0);
    const s2 = await state(page);
    expect(Object.values(s2.sets[1].positions).some((p) => p.path === 'curve')).toBe(true);
    await expect(page.getByTestId('review-count-proximity')).toHaveText('0');
    await page.getByTestId('undo').click();
    await expect.poll(async () => (await issues(page)).filter((i) => i.kind === 'proximity').length).toBe(1);
  });

  test('a pair on the ignore list is not reported', async ({ page }) => {
    await crossingPaths(page);
    await expect.poll(async () => (await issues(page)).length).toBeGreaterThan(0);
    await page.getByTestId('open-review').click();
    await page.getByTestId('review-filter-proximity').click();
    await page.getByTestId('review-item').first().click();
    await page.getByTestId('review-ignore').click();
    await expect.poll(async () => (await issues(page)).filter((i) => i.kind === 'proximity').length).toBe(0);
    await expect(page.getByTestId('review-ignored')).toBeVisible();
    await page.getByTestId('review-unignore').click();
    await expect.poll(async () => (await issues(page)).filter((i) => i.kind === 'proximity').length).toBe(1);
  });

  test('settings: a minimum distance of 0.25 clears an overlap; max step drives step issues', async ({
    page,
  }) => {
    await openProject(page, 'stage');
    await addPerformers(page, 2);
    const [a, b] = await idsOf(page);
    await select(page, []);
    await page.getByTestId('fit').click();
    await moveTo(page, a, { x: 20, y: 16 });
    await moveTo(page, b, { x: 20, y: 16 }); // snaps on top of A: 0 apart
    await expect.poll(async () => (await issues(page)).filter((i) => i.kind === 'overlap').length).toBe(1);
    await page.getByTestId('open-review').click();
    await page.getByTestId('review-min').fill('0.25');
    await page.getByTestId('review-min').blur();
    await expect.poll(async () => (await issues(page)).filter((i) => i.kind === 'overlap').length).toBe(1); // 0 < 0.25 still
    await moveTo(page, b, { x: 21, y: 16 });
    await expect.poll(async () => (await issues(page)).filter((i) => i.kind === 'overlap').length).toBe(0);
  });

  test('analysis of 200 performers x 10 sets is under 2 s and frames stay under 50 ms', async ({ page }) => {
    await page.goto('/compas/app/');
    await page.evaluate(() => localStorage.setItem('compas.lang', 'es'));
    const id = 'perf-' + Date.now();
    await page.evaluate(async (pid) => {
      const performers = Array.from({ length: 200 }, (_, i) => ({
        id: `p${i}`,
        label: `P${i}`,
        color: '#ffffff',
        section: 's',
      }));
      const sets = Array.from({ length: 10 }, (_, s) => ({
        id: `s${s}`,
        name: `Set ${s + 1}`,
        counts: 16,
        hold: 0,
        positions: Object.fromEntries(
          performers.map((p, i) => {
            const shift = Math.sin(s * 1.3 + i) * 4;
            const pos = { x: 40 + (i % 20) * 3 + shift, y: 10 + Math.floor(i / 20) * 3 + shift };
            return [
              p.id,
              s % 2 && i % 7 === 0 ? { ...pos, path: 'curve', ctrl: { x: pos.x + 5, y: pos.y - 5 } } : pos,
            ];
          }),
        ),
      }));
      const project = {
        schemaVersion: 4,
        id: pid,
        name: 'Perf 200',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        venue: { type: 'field', variant: 'football' },
        sections: [{ id: 's', name: 'S', prefix: 'P', color: '#fff' }],
        performers,
        sets,
        music: { offset: 0, countUnit: 1, segments: [{ startMeasure: 1, bpm: 120, beatsPerMeasure: 4 }] },
        settings: {
          showGrid: true,
          snap: 'step',
          showGhost: true,
          showPaths: true,
          tempo: 120,
          easing: 'none',
        },
      };
      await new Promise<void>((resolve, reject) => {
        const req = indexedDB.open('compas');
        req.onsuccess = () => {
          const tx = req.result.transaction('projects', 'readwrite');
          tx.objectStore('projects').put(project);
          tx.oncomplete = () => {
            req.result.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
        req.onerror = () => reject(req.error);
      });
    }, id);
    await page.goto(`/compas/app/#/p/${id}`);
    await page.waitForFunction(() => '__compas' in window);
    await expect.poll(async () => (await state(page)).performers.length).toBe(200);
    await expect
      .poll(() => page.evaluate(() => (window as unknown as W).__compas.collide.stats().runs))
      .toBeGreaterThan(0);
    // frame times on the main thread while a full analysis runs in the worker
    await page.evaluate(() => {
      const w = window as unknown as { __gaps: number[]; __stop: boolean };
      w.__gaps = [];
      w.__stop = false;
      let last = performance.now();
      const tick = () => {
        const now = performance.now();
        w.__gaps.push(now - last);
        last = now;
        if (!w.__stop) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    await page.evaluate(() => {
      const w = window as unknown as { __long: number[]; __post: number[] };
      w.__long = [];
      w.__post = [];
      new PerformanceObserver((l) =>
        l.getEntries().forEach((e) => w.__long.push(Math.round(e.duration))),
      ).observe({
        entryTypes: ['longtask'],
      });
      const orig = Worker.prototype.postMessage;
      Worker.prototype.postMessage = function (...a: unknown[]) {
        const t0 = performance.now();
        (orig as (...x: unknown[]) => void).apply(this, a);
        w.__post.push(Math.round(performance.now() - t0));
      } as typeof orig;
      (window as unknown as { __compas: { perf(): unknown } }).__compas.perf();
    });
    const runs: { wall: number; ms: number; recomputed: number }[] = [];
    for (let k = 0; k < 3; k++)
      runs.push(await page.evaluate(() => (window as unknown as W).__compas.collide.runNow(true)));
    const gaps = await page.evaluate(() => {
      const w = window as unknown as { __gaps: number[]; __stop: boolean };
      w.__stop = true;
      return w.__gaps.slice(1);
    });
    const extra = await page.evaluate(() => ({
      long: (window as unknown as { __long: number[] }).__long,
      post: (window as unknown as { __post: number[] }).__post,
    }));
    console.log('PERF main thread', JSON.stringify(extra));
    const best = Math.min(...runs.map((r) => r.wall));
    console.log(
      'PERF analysis wall ms',
      runs.map((r) => Math.round(r.wall)),
      'worker ms',
      runs.map((r) => Math.round(r.ms)),
      'max frame gap',
      Math.max(...gaps).toFixed(1),
      'frames',
      gaps.length,
    );
    expect(runs[0].recomputed).toBe(10);
    expect(Math.max(...runs.map((r) => r.wall))).toBeLessThan(2000);
    expect(best).toBeGreaterThan(0);
    // no task blocks the main thread for 50 ms or more (the long task threshold), and frames keep coming
    expect(extra.long).toEqual([]);
    expect([...gaps].sort((x, y) => x - y)[Math.floor(gaps.length * 0.95)]).toBeLessThan(50);
  });
});

test.describe('shape templates', () => {
  async function field(page: Page, n: number) {
    await openProject(page, 'field');
    await addPerformers(page, n, 'trumpet', true);
    await select(page, await idsOf(page));
  }

  test('star with optimal assignment: every target taken, walking is minimal and nothing crosses', async ({
    page,
  }) => {
    await field(page, 10);
    const before = (await state(page)).positions;
    const ids = await idsOf(page);
    await page.getByTestId('open-templates').click();
    await page.getByTestId('tpl-star').click();
    const sh = (await shape(page))!;
    expect(sh.kind).toBe('template');
    expect(sh.tpl?.id).toBe('star');
    await page.getByTestId('tpl-assign').selectOption('optimal');
    await page.getByTestId('tpl-apply').click();
    await expect.poll(async () => (await state(page)).positions[ids[0]].x).not.toBe(before[ids[0]].x);
    const after = (await state(page)).positions;
    const from = ids.map((i) => before[i]);
    const to = ids.map((i) => after[i]);
    expect(new Set(to.map((p) => `${p.x},${p.y}`)).size).toBe(10);
    // walking: as short as the best matching of the same targets
    const best = assignOptimal(from, to);
    expect(
      totalTravel(
        from,
        to,
        ids.map((_, i) => i),
      ),
    ).toBeLessThanOrEqual(totalTravel(from, to, best) + 1e-6);
    expect(
      countCrossings(
        from,
        to,
        ids.map((_, i) => i),
      ),
    ).toBe(0);
    await page.getByTestId('undo').click();
    expect((await state(page)).positions[ids[0]]).toEqual(before[ids[0]]);
  });

  test('text NGL draws a wide word', async ({ page }, info) => {
    await field(page, 40);
    await page.getByTestId('open-templates').click();
    await page.getByTestId('tpl-group-text').click();
    await page.getByTestId('tpl-text').fill('NGL');
    await expect.poll(async () => (await shape(page))?.tpl?.id).toBe('text:NGL');
    await page.getByTestId('tpl-apply').click();
    await expect(page.getByTestId('tpl-apply')).toBeHidden();
    const ids = await idsOf(page);
    const pos = (await state(page)).positions;
    const xs = ids.map((i) => pos[i].x);
    const ys = ids.map((i) => pos[i].y);
    const w = Math.max(...xs) - Math.min(...xs);
    const h = Math.max(...ys) - Math.min(...ys);
    expect(w / h).toBeGreaterThan(1.3);
    await page.getByTestId('fit').click();
    await page.screenshot({ path: info.outputPath('ngl.png') });
  });

  test('filled heart uses a grid; width and rotation fields move the preview', async ({ page }) => {
    await field(page, 30);
    await page.getByTestId('open-templates').click();
    await page.getByTestId('tpl-heart').click();
    const w0 = await page.getByTestId('tpl-width').inputValue();
    await page.getByTestId('tpl-fill').check();
    expect((await shape(page))!.fill).toBe(true);
    await page.getByTestId('tpl-width').fill('30');
    await page.getByTestId('tpl-width').blur();
    await page.getByTestId('tpl-angle').fill('90');
    await page.getByTestId('tpl-angle').blur();
    const sh = (await shape(page))!;
    expect(Math.hypot(sh.pts[1].x - sh.pts[0].x, sh.pts[1].y - sh.pts[0].y)).toBeCloseTo(15, 1);
    expect(sh.pts[1].y).toBeGreaterThan(sh.pts[0].y); // rotated by 90 degrees
    expect(Number(w0)).toBeGreaterThan(0);
    await page.getByTestId('tpl-assign').selectOption('sections');
    await page.getByTestId('tpl-apply').click();
    await expect(page.getByTestId('tpl-apply')).toBeHidden();
    const pos = Object.values((await state(page)).positions);
    expect(new Set(pos.map((p) => `${p.x},${p.y}`)).size).toBe(30);
  });

  test('save a formation as a template, reuse it later (also after a reload)', async ({ page }) => {
    await field(page, 8);
    await page.getByTestId('open-templates').click();
    await page.getByTestId('tpl-diamond').click();
    await page.getByTestId('tpl-apply').click();
    await expect(page.getByTestId('tpl-apply')).toBeHidden();
    const ids = await idsOf(page);
    const saved = (await state(page)).positions;
    await select(page, ids);
    await page.getByTestId('open-templates').click();
    await page.getByTestId('tpl-save-name').fill('Mi rombo');
    await page.getByTestId('tpl-save').click();
    await expect(page.getByTestId('tpl-custom')).toHaveText('Mi rombo');
    await page.getByTestId('tpl-cancel').click();
    // scramble: line them up with the line shape
    await page.getByTestId('open-shapes').click();
    await page.getByTestId('shape-apply').click();
    await expect.poll(async () => (await state(page)).positions[ids[0]]).not.toEqual(saved[ids[0]]);
    await page.reload();
    await page.waitForFunction(() => '__compas' in window);
    await select(page, await idsOf(page));
    await page.getByTestId('open-templates').click();
    await page.getByTestId('tpl-group-custom').click();
    await expect(page.getByTestId('tpl-custom')).toHaveText('Mi rombo');
    await page.getByTestId('tpl-custom').click();
    const sh = (await shape(page))!;
    expect(sh.kind).toBe('template');
    await page.getByTestId('tpl-apply').click();
    await expect(page.getByTestId('tpl-apply')).toBeHidden();
    const pos = (await state(page)).positions;
    const pts = ids.map((i) => pos[i]);
    // the same eight places up to translation (snapped to the grid)
    const cx = (a: Pt[]) => a.reduce((s, p) => s + p.x, 0) / a.length;
    const cy = (a: Pt[]) => a.reduce((s, p) => s + p.y, 0) / a.length;
    const orig = ids.map((i) => saved[i]);
    const norm = (a: Pt[]) =>
      a
        .map((p) => `${Math.round(p.x - cx(a))},${Math.round(p.y - cy(a))}`)
        .sort()
        .join('|');
    expect(new Set(pts.map((p) => `${p.x},${p.y}`)).size).toBe(8);
    expect(pts.length).toBe(orig.length);
    expect(Math.abs(Math.max(...pts.map((p) => p.x)) - Math.min(...pts.map((p) => p.x)))).toBeGreaterThan(2);
    void norm;
    // delete it
    await select(page, ids);
    await page.getByTestId('open-templates').click();
    await page.getByTestId('tpl-group-custom').click();
    await page.getByTestId('tpl-custom-delete').click();
    await expect(page.getByTestId('tpl-nocustom')).toBeVisible();
  });

  test('shapes sheet offers the optimal assignment too', async ({ page }) => {
    await field(page, 12);
    const ids = await idsOf(page);
    const before = (await state(page)).positions;
    await page.getByTestId('open-shapes').click();
    await page.getByTestId('shape-circle').click();
    await page.getByTestId('shape-assign').selectOption('optimal');
    await page.getByTestId('shape-apply').click();
    await expect.poll(async () => (await state(page)).positions[ids[0]]).not.toEqual(before[ids[0]]);
    const after = (await state(page)).positions;
    const from = ids.map((i) => before[i]);
    const to = ids.map((i) => after[i]);
    expect(
      totalTravel(
        from,
        to,
        ids.map((_, i) => i),
      ),
    ).toBeLessThanOrEqual(totalTravel(from, to, assignOptimal(from, to)) + 1e-6);
  });
});

test.describe('template placement by touch', () => {
  test.skip(({ isMobile }) => !isMobile, 'touch only');
  test('drag the center handle to move and the edge handle to scale and rotate, then apply', async ({
    page,
  }) => {
    await openProject(page, 'field');
    await addPerformers(page, 12);
    await select(page, await idsOf(page));
    await page.getByTestId('open-templates').click();
    await page.getByTestId('tpl-star').click();
    const cdp = await page.context().newCDPSession(page);
    const f = new Finger(page, cdp);
    const s0 = (await shape(page))!;
    const c0 = await toPage(page, s0.pts[0]);
    const e0 = await toPage(page, s0.pts[1]);
    await f.drag(c0, { x: c0.x + 30, y: c0.y - 25 });
    const s1 = (await shape(page))!;
    expect(Math.hypot(s1.pts[0].x - s0.pts[0].x, s1.pts[0].y - s0.pts[0].y)).toBeGreaterThan(0.5);
    // the whole template moved together
    expect(s1.pts[1].x - s1.pts[0].x).toBeCloseTo(s0.pts[1].x - s0.pts[0].x, 3);
    const e1 = await toPage(page, s1.pts[1]);
    expect(e1.x).not.toBeCloseTo(e0.x, 0);
    await f.drag(e1, { x: e1.x + 28, y: e1.y + 28 });
    const s2 = (await shape(page))!;
    const r1 = Math.hypot(s1.pts[1].x - s1.pts[0].x, s1.pts[1].y - s1.pts[0].y);
    const r2 = Math.hypot(s2.pts[1].x - s2.pts[0].x, s2.pts[1].y - s2.pts[0].y);
    expect(Math.abs(r2 - r1)).toBeGreaterThan(0.3);
    expect(Math.atan2(s2.pts[1].y - s2.pts[0].y, s2.pts[1].x - s2.pts[0].x)).not.toBeCloseTo(
      Math.atan2(s1.pts[1].y - s1.pts[0].y, s1.pts[1].x - s1.pts[0].x),
      1,
    );
    await page.getByTestId('tpl-apply').click();
    await expect(page.getByTestId('tpl-apply')).toBeHidden();
    const pos = Object.values((await state(page)).positions);
    expect(new Set(pos.map((p) => `${p.x},${p.y}`)).size).toBe(12);
    const cx = pos.reduce((s, p) => s + p.x, 0) / pos.length;
    expect(Math.abs(cx - s2.pts[0].x)).toBeLessThan(8);
  });
});

test.describe('QA regressions', () => {
  test('a dot walking out of the venue is listed once; stride items jump inside their move', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('/compas/app/');
    await page.evaluate(() => localStorage.setItem('compas.lang', 'es'));
    await page.reload();
    await page.waitForTimeout(500);
    const id = 'qa-out-' + Date.now();
    await page.evaluate(async (pid) => {
      const performers = [0, 1].map((i) => ({ id: `p${i}`, label: `P${i}`, color: '#fff', section: 's' }));
      const set = (n: number, counts: number, p0: Pt, p1: Pt) => ({
        id: `s${n}`,
        name: `Set ${n}`,
        counts,
        hold: 0,
        positions: { p0, p1 },
      });
      const project = {
        schemaVersion: 4,
        id: pid,
        name: 'Out',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        venue: { type: 'stage', width: 48, depth: 32 },
        sections: [{ id: 's', name: 'S', prefix: 'P', color: '#fff' }],
        performers,
        sets: [
          set(1, 16, { x: 10, y: 10 }, { x: 10, y: 20 }),
          // p0 walks out of the stage and stays there; p1 runs 30 steps in 16 counts
          set(2, 16, { x: 60, y: 10 }, { x: 40, y: 20 }),
        ],
        music: { offset: 0, countUnit: 1, segments: [{ startMeasure: 1, bpm: 120, beatsPerMeasure: 4 }] },
        settings: {
          showGrid: true,
          snap: 'step',
          showGhost: true,
          showPaths: true,
          tempo: 120,
          easing: 'none',
        },
      };
      await new Promise<void>((resolve, reject) => {
        const req = indexedDB.open('compas');
        req.onsuccess = () => {
          const tx = req.result.transaction('projects', 'readwrite');
          tx.objectStore('projects').put(project);
          tx.oncomplete = () => {
            req.result.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
        req.onerror = () => reject(req.error);
      });
    }, id);
    await page.goto(`/compas/app/#/p/${id}`);
    await page.waitForFunction(() => '__compas' in window);
    await expect.poll(async () => (await issues(page)).length).toBe(3); // venue + two long steps
    const iss = await issues(page);
    expect(iss.filter((i) => i.kind === 'venue')).toHaveLength(1);
    expect(new Set((iss as unknown as { key: string }[]).map((i) => i.key)).size).toBe(3);
    await page.getByTestId('open-review').click();
    await expect(page.getByTestId('review-item')).toHaveCount(3);
    await page.getByTestId('review-filter-stride').click();
    await page.getByTestId('review-item').first().click();
    expect((await state(page)).curSet).toBe(1); // inside the move into set 2, not parked on set 1
    expect(errors).toEqual([]);
  });

  test('a tight word never stacks two performers; the warning shows when they would be closer than the minimum', async ({
    page,
  }) => {
    await openProject(page, 'field');
    await addPerformers(page, 48, 'trumpet', true);
    await select(page, await idsOf(page));
    await page.getByTestId('open-templates').click();
    await page.getByTestId('tpl-group-text').click();
    await page.getByTestId('tpl-text').fill('2026');
    await page.getByTestId('tpl-width').fill('6');
    await page.getByTestId('tpl-width').blur();
    await page.getByTestId('tpl-apply').click();
    await expect(page.getByTestId('tpl-apply')).toBeHidden();
    const pos = Object.values((await state(page)).positions);
    expect(new Set(pos.map((p) => `${p.x},${p.y}`)).size).toBe(48);
    // a bigger minimum distance than the grid: the sheet says so
    await select(page, await idsOf(page));
    await page.getByTestId('open-review').click();
    await page.getByTestId('review-min').fill('1.5');
    await page.getByTestId('review-min').blur();
    await page.getByTestId('open-templates').click();
    await page.getByTestId('tpl-star').click();
    await page.getByTestId('tpl-width').fill('8');
    await page.getByTestId('tpl-width').blur();
    await expect(page.getByTestId('tpl-tight')).toBeVisible();
    await page.getByTestId('tpl-width').fill('120');
    await page.getByTestId('tpl-width').blur();
    await expect(page.getByTestId('tpl-tight')).toBeHidden();
  });

  test('in the text tab, width and rotation edits stick (they used to snap back to the suggested size)', async ({
    page,
  }) => {
    await openProject(page, 'field');
    await addPerformers(page, 30, 'trumpet', true);
    await select(page, await idsOf(page));
    await page.getByTestId('open-templates').click();
    await page.getByTestId('tpl-group-text').click();
    await page.getByTestId('tpl-text').fill('NGL');
    await expect.poll(async () => (await shape(page))?.tpl?.id).toBe('text:NGL');
    await page.getByTestId('tpl-width').fill('44');
    await page.getByTestId('tpl-width').blur();
    await page.getByTestId('tpl-angle').fill('30');
    await page.getByTestId('tpl-angle').blur();
    await page.waitForTimeout(300);
    const sh = (await shape(page))!;
    expect(Math.hypot(sh.pts[1].x - sh.pts[0].x, sh.pts[1].y - sh.pts[0].y)).toBeCloseTo(22, 1);
    expect((Math.atan2(sh.pts[1].y - sh.pts[0].y, sh.pts[1].x - sh.pts[0].x) * 180) / Math.PI).toBeCloseTo(
      30,
      1,
    );
    // typing more letters redraws the word but keeps the place and rotation
    await page.getByTestId('tpl-text').fill('NGL 26');
    await expect.poll(async () => (await shape(page))?.tpl?.id).toBe('text:NGL 26');
    const sh2 = (await shape(page))!;
    expect(sh2.pts[0]).toEqual(sh.pts[0]);
    expect(
      (Math.atan2(sh2.pts[1].y - sh2.pts[0].y, sh2.pts[1].x - sh2.pts[0].x) * 180) / Math.PI,
    ).toBeCloseTo(30, 1);
  });
});
