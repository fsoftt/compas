import { expect, test, type Page } from '@playwright/test';
import { addPerformers, moveTo, openProject, seek, select, state } from './helpers';

// WebGL in headless Chromium goes through SwiftShader (software): every test here is about state, not pixels.
test.use({
  launchOptions: {
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  },
});
test.setTimeout(120_000);

type Cam = {
  mode: string;
  orbit: { theta: number; phi: number; radius: number };
};
type Pose = { yaw: number; legYaw: number; skin: number; hair: number; x: number; z: number };
type V3 = {
  camera(): Cam;
  mode(): string;
  frames(): number;
  pose(id: string): Pose | undefined;
  labels(): string[];
  setMode(m: string): void;
};
const v3 = <T>(page: Page, fn: (v: V3) => T) =>
  page.evaluate(`(${fn.toString()})(window.__view3d)`) as Promise<T>;
const cam = (page: Page) => v3(page, (v) => v.camera());

async function open3d(page: Page, mode?: 'free' | 'drone' | 'stand') {
  await page.getByTestId('open-3d').click();
  await expect(page.getByTestId('view3d-canvas')).toBeVisible();
  await expect.poll(() => v3(page, (v) => v.frames())).toBeGreaterThan(0);
  if (mode) {
    await page.getByTestId(`cam-${mode}`).click();
    await expect.poll(() => v3(page, (v) => v.mode())).toBe(mode);
  }
}

test.describe('camera controls', () => {
  test('buttons turn, raise, zoom and reset; they take the camera to Libre from any camera', async ({
    page,
  }) => {
    await openProject(page, 'field', 'Cam');
    await addPerformers(page, 6);
    await open3d(page, 'stand');
    await page.getByTestId('ctl-reset').click();
    const start = (await cam(page)).orbit;
    await page.getByTestId('cam-stand').click();
    await expect.poll(() => v3(page, (v) => v.mode())).toBe('stand');
    // from Tribuna: pressing a button switches to Libre and moves
    await page.getByTestId('ctl-left').click();
    await expect.poll(async () => (await cam(page)).mode).toBe('free');
    await expect(page.getByTestId('cam-free')).toHaveAttribute('aria-pressed', 'true');
    const a = (await cam(page)).orbit;
    expect(a.theta).toBeGreaterThan(start.theta); // left: the view turns left
    await page.getByTestId('ctl-right').click();
    await page.getByTestId('ctl-right').click();
    const b = (await cam(page)).orbit;
    expect(b.theta).toBeLessThan(a.theta);
    await page.getByTestId('ctl-up').click();
    const c = (await cam(page)).orbit;
    expect(c.phi).toBeLessThan(b.phi);
    await page.getByTestId('ctl-down').click();
    await page.getByTestId('ctl-down').click();
    expect((await cam(page)).orbit.phi).toBeGreaterThan(c.phi);
    const r0 = (await cam(page)).orbit.radius;
    await page.getByTestId('ctl-in').click();
    const r1 = (await cam(page)).orbit.radius;
    expect(r1).toBeLessThan(r0);
    await page.getByTestId('ctl-out').click();
    await page.getByTestId('ctl-out').click();
    expect((await cam(page)).orbit.radius).toBeGreaterThan(r1);
    // reset: back to the starting viewpoint
    await page.getByTestId('ctl-reset').click();
    const r = (await cam(page)).orbit;
    expect(r.theta).toBeCloseTo(start.theta, 3);
    expect(r.phi).toBeCloseTo(start.phi, 3);
    expect(r.radius).toBeCloseTo(start.radius, 2);
    // and from the drone too
    await page.getByTestId('cam-drone').click();
    await expect.poll(() => v3(page, (v) => v.mode())).toBe('drone');
    await page.getByTestId('ctl-in').click();
    await expect.poll(() => v3(page, (v) => v.mode())).toBe('free');
    await expect(page.getByTestId('cam-free')).toHaveAttribute('aria-pressed', 'true');
  });

  test('buttons are at least 44 px, labelled in Spanish and English, and stay off the top bar', async ({
    page,
  }) => {
    await openProject(page, 'field', 'Cam44');
    await addPerformers(page, 4);
    await open3d(page);
    const ids = ['in', 'out', 'up', 'down', 'left', 'right', 'reset', 'help', 'toggle'];
    const es = [
      'Acercar',
      'Alejar',
      'Subir cámara',
      'Bajar cámara',
      'Girar a la izquierda',
      'Girar a la derecha',
      'Restablecer vista',
      'Ayuda de gestos',
      'Ocultar controles de cámara',
    ];
    const box = (await page.getByTestId('view3d').boundingBox())!;
    for (const [i, id] of ids.entries()) {
      const el = page.getByTestId(`ctl-${id}`);
      await expect(el).toHaveAttribute('aria-label', es[i]);
      const bb = (await el.boundingBox())!;
      expect(bb.width, id).toBeGreaterThanOrEqual(44);
      expect(bb.height, id).toBeGreaterThanOrEqual(44);
      // bottom right corner of the view
      expect(bb.x + bb.width, id).toBeLessThanOrEqual(box.x + box.width);
      expect(bb.y + bb.height, id).toBeLessThanOrEqual(box.y + box.height);
      expect(bb.x, id).toBeGreaterThan(box.x + box.width / 2);
      expect(bb.y, id).toBeGreaterThan(box.y + box.height / 2 - 60);
    }
    // the pad is small: it never takes more than ~a third of the width of a phone
    const pad = (await page.getByTestId('view3d-ctl').boundingBox())!;
    expect(pad.width).toBeLessThan(box.width / 2);
    // English
    await page.evaluate(() => localStorage.setItem('compas.lang', 'en'));
    await page.reload();
    await page.waitForFunction(() => '__compas' in window);
    await open3d(page);
    await expect(page.getByTestId('ctl-left')).toHaveAttribute('aria-label', 'Rotate left');
    await expect(page.getByTestId('ctl-reset')).toHaveAttribute('aria-label', 'Reset view');
    await expect(page.getByTestId('ctl-help')).toHaveAttribute('aria-label', 'Gesture help');
  });

  test('the pad collapses to one button and remembers it', async ({ page }) => {
    await openProject(page, 'field', 'Collapse');
    await addPerformers(page, 3);
    await open3d(page);
    await expect(page.getByTestId('ctl-left')).toBeVisible();
    await page.getByTestId('ctl-toggle').click();
    await expect(page.getByTestId('ctl-left')).toHaveCount(0);
    await expect(page.getByTestId('ctl-toggle')).toHaveAttribute('aria-label', 'Mostrar controles de cámara');
    const bb = (await page.getByTestId('ctl-toggle').boundingBox())!;
    expect(bb.width).toBeGreaterThanOrEqual(44);
    await page.getByTestId('view3d-close').click();
    await open3d(page);
    await expect(page.getByTestId('ctl-left')).toHaveCount(0); // remembered
    await page.getByTestId('ctl-toggle').click();
    await expect(page.getByTestId('ctl-left')).toBeVisible();
  });

  test('holding a button keeps rotating until it is released', async ({ page }) => {
    await openProject(page, 'field', 'Hold');
    await addPerformers(page, 6);
    await open3d(page, 'free');
    const t0 = (await cam(page)).orbit.theta;
    // one quick press = one notch (0.2 rad)
    await page.getByTestId('ctl-right').click();
    const tap = t0 - (await cam(page)).orbit.theta;
    expect(tap).toBeGreaterThan(0.1);
    expect(tap).toBeLessThan(0.35);
    const t1 = (await cam(page)).orbit.theta;
    const bb = (await page.getByTestId('ctl-right').boundingBox())!;
    await page.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2);
    await page.mouse.down();
    await expect
      .poll(async () => t1 - (await cam(page)).orbit.theta, { timeout: 15000 })
      .toBeGreaterThan(tap * 1.5); // its own notch plus the held rotation (slow CI runs few frames)
    await page.mouse.up();
    // released: it stops
    const after = (await cam(page)).orbit.theta;
    await page.waitForTimeout(400);
    expect((await cam(page)).orbit.theta).toBeCloseTo(after, 6);
    // and holding left turns the other way
    const lb = (await page.getByTestId('ctl-left').boundingBox())!;
    await page.mouse.move(lb.x + lb.width / 2, lb.y + lb.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(1100);
    await page.mouse.up();
    expect((await cam(page)).orbit.theta).toBeGreaterThan(after);
  });

  test('keyboard: arrows turn and tilt, + and - zoom, 0 resets; the dots do not move', async ({ page }) => {
    await openProject(page, 'field', 'Keys');
    await addPerformers(page, 4);
    const before = (await state(page)).positions;
    await select(page, [(await state(page)).performers[0].id]);
    await open3d(page, 'stand');
    await page.getByTestId('ctl-reset').click();
    const start = (await cam(page)).orbit;
    await page.getByTestId('cam-stand').click();
    await expect.poll(() => v3(page, (v) => v.mode())).toBe('stand');
    await page.keyboard.press('ArrowLeft');
    await expect.poll(async () => (await cam(page)).mode).toBe('free');
    const a = (await cam(page)).orbit;
    expect(a.theta).toBeGreaterThan(start.theta);
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    expect((await cam(page)).orbit.theta).toBeLessThan(a.theta);
    const p0 = (await cam(page)).orbit.phi;
    await page.keyboard.press('ArrowUp');
    expect((await cam(page)).orbit.phi).toBeLessThan(p0);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    expect((await cam(page)).orbit.phi).toBeGreaterThan(p0);
    const r0 = (await cam(page)).orbit.radius;
    await page.keyboard.press('+');
    const r1 = (await cam(page)).orbit.radius;
    expect(r1).toBeLessThan(r0);
    await page.keyboard.press('-');
    await page.keyboard.press('-');
    expect((await cam(page)).orbit.radius).toBeGreaterThan(r1);
    // holding an arrow keeps turning
    const h0 = (await cam(page)).orbit.theta;
    await page.keyboard.down('ArrowLeft');
    // one notch is 0.2 rad: more than that means the key is held and still turning (slow CI runs few frames)
    await expect
      .poll(async () => (await cam(page)).orbit.theta - h0, { timeout: 15000 })
      .toBeGreaterThan(0.3);
    await page.keyboard.up('ArrowLeft');
    await page.keyboard.press('0');
    const r = (await cam(page)).orbit;
    expect(r.theta).toBeCloseTo(start.theta, 3);
    expect(r.radius).toBeCloseTo(start.radius, 2);
    // the selected dot was not nudged and the clock did not move
    await page.getByTestId('view3d-close').click();
    const after = await state(page);
    expect(after.positions).toEqual(before);
    expect(after.time).toBe(0);
  });
});

test.describe('gesture hint', () => {
  test('shows on the first open, fades by itself, stays away next time and comes back with ?', async ({
    page,
  }) => {
    await openProject(page, 'field', 'Hint');
    await addPerformers(page, 3);
    await open3d(page);
    const hint = page.getByTestId('view3d-hint');
    await expect(hint).toBeVisible();
    // fades after ~4 s and is removed
    await expect(hint).toHaveCount(0, { timeout: 9000 });
    expect(await page.evaluate(() => localStorage.getItem('compas.v3d.hintSeen'))).toBe('1');
    // next time on this device: nothing
    await page.getByTestId('view3d-close').click();
    await open3d(page);
    await page.waitForTimeout(600);
    await expect(page.getByTestId('view3d-hint')).toHaveCount(0);
    // ? shows it again
    await page.getByTestId('ctl-help').click();
    await expect(page.getByTestId('view3d-hint')).toBeVisible();
    await expect(page.getByTestId('view3d-hint')).toHaveCount(0, { timeout: 9000 });
  });
});

test.describe('facing', () => {
  /** One performer sliding 12 steps to the side (and one marching straight ahead, toward the audience). */
  async function slideShow(page: Page) {
    await openProject(page, 'field', 'Facing');
    await addPerformers(page, 2);
    await page.getByTestId('set-add').click();
    const s = await state(page);
    const [a, b] = s.performers.map((p) => p.id);
    await select(page, []);
    await moveTo(page, a, { x: s.positions[a].x + 12, y: s.positions[a].y });
    await select(page, []);
    await moveTo(page, b, { x: s.positions[b].x, y: s.positions[b].y + 12 });
    return { a, b, s };
  }
  const pose = (page: Page, id: string) =>
    page.evaluate((i) => (window as unknown as { __view3d: V3 }).__view3d.pose(i), id) as Promise<Pose>;
  async function midMove(page: Page) {
    const s = await state(page);
    // halfway through the walk into set 2
    await seek(page, 8);
    await page.waitForTimeout(2000);
    return s;
  }

  test('sideways and backward moves look to the front by default; "Movimiento" turns along the move', async ({
    page,
  }) => {
    const { a, b } = await slideShow(page);
    await open3d(page, 'stand');
    await midMove(page);
    // slide to the right in the plan: auto looks at the audience (yaw 0), the legs walk sideways (+-90 deg)
    let pa = await pose(page, a);
    expect(Math.abs(pa.yaw)).toBeLessThan(0.1);
    expect(Math.abs(Math.abs(pa.legYaw) - Math.PI / 2)).toBeLessThan(0.3);
    // marching toward the audience: looks where it goes, legs in line with the body
    const pb = await pose(page, b);
    expect(Math.abs(pb.yaw)).toBeLessThan(0.15);
    expect(Math.abs(pb.legYaw)).toBeLessThan(0.1);
    // "Movimiento" for the slider: the body turns along the move (to +x = 90 deg)
    await page.getByTestId('view3d-close').click();
    await seek(page, 16);
    await page.getByTestId('set-chip').nth(1).click();
    await select(page, [a]);
    await page.getByTestId('open-path').click();
    await page.getByTestId('facing-move').click();
    expect((await state(page)).sets[1].positions[a].facing).toBe('move');
    await page.getByTestId('sheet-close').click();
    await open3d(page, 'stand');
    await midMove(page);
    pa = await pose(page, a);
    expect(Math.abs(Math.abs(pa.yaw) - Math.PI / 2)).toBeLessThan(0.15);
    expect(Math.abs(pa.legYaw)).toBeLessThan(0.1);
    // "Atras": looks away from the audience, legs follow the slide
    await page.getByTestId('view3d-close').click();
    await seek(page, 16); // back on set 2: sheets need a set, not a point between two
    await select(page, [a]);
    await page.getByTestId('open-path').click();
    await page.getByTestId('facing-back').click();
    await page.getByTestId('sheet-close').click();
    await open3d(page, 'stand');
    await midMove(page);
    pa = await pose(page, a);
    expect(Math.abs(Math.abs(pa.yaw) - Math.PI)).toBeLessThan(0.15);
    // back to automatic
    await page.getByTestId('view3d-close').click();
    await seek(page, 16); // back on set 2: sheets need a set, not a point between two
    await select(page, [a]);
    await page.getByTestId('open-path').click();
    await page.getByTestId('facing-auto').click();
    expect((await state(page)).sets[1].positions[a].facing).toBeUndefined();
    await page.getByTestId('sheet-close').click();
  });

  test('turning automatic orientation off makes everyone follow their move', async ({ page }) => {
    const { a } = await slideShow(page);
    await page.getByTestId('set-chip').nth(1).click();
    await select(page, [a]);
    await page.getByTestId('open-path').click();
    await page.getByTestId('facing-auto-setting').uncheck();
    expect((await state(page)).settings.autoFacing).toBe(false);
    await expect(page.getByTestId('facing-auto')).toHaveCount(0);
    await expect(page.getByTestId('facing-move')).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('sheet-close').click();
    await open3d(page, 'stand');
    await midMove(page);
    const pa = await pose(page, a);
    expect(Math.abs(Math.abs(pa.yaw) - Math.PI / 2)).toBeLessThan(0.15);
  });

  test('the choice is undoable and survives a reload', async ({ page }) => {
    const { a } = await slideShow(page);
    await page.getByTestId('set-chip').nth(1).click();
    await select(page, [a]);
    await page.getByTestId('open-path').click();
    await page.getByTestId('facing-front').click();
    await expect(page.getByTestId('facing-front')).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('sheet-close').click();
    await page.getByTestId('undo').click();
    expect((await state(page)).sets[1].positions[a].facing).toBeUndefined();
    await page.getByTestId('redo').click();
    expect((await state(page)).sets[1].positions[a].facing).toBe('front');
    await page.waitForTimeout(1200); // autosave
    await page.reload();
    await page.waitForFunction(() => '__compas' in window);
    expect((await state(page)).sets[1].positions[a].facing).toBe('front');
  });
});

test.describe('names and looks', () => {
  test('"Ver como" and the floating names use "T1 · Ana" when the performer has a member name', async ({
    page,
  }) => {
    await openProject(page, 'field', 'Nombres');
    await addPerformers(page, 3, 'trumpet', false);
    const ids = (await state(page)).performers.map((p) => p.id);
    await select(page, [ids[0]]);
    await page.getByTestId('perf-person-input').fill('Ana');
    await page.getByTestId('perf-person-input').blur();
    await page.getByTestId('sheet-close').click();
    await open3d(page);
    await page.getByTestId('view3d-labels').click();
    await expect.poll(() => v3(page, (v) => v.labels())).toEqual(['T1 · Ana', 'T2', 'T3']);
    await page.getByTestId('cam-foot').click();
    const opts = await page.getByTestId('view3d-who').locator('option').allTextContents();
    expect(opts).toEqual(['T1 · Ana', 'T2', 'T3']);
    // a name typed while the 3D view is closed shows up next time
    await page.getByTestId('view3d-close').click();
    await select(page, [ids[1]]);
    await page.getByTestId('open-performers').click();
    await page.getByTestId('perf-person-input').fill('Luis');
    await page.getByTestId('perf-person-input').blur();
    await page.getByTestId('sheet-close').click();
    await open3d(page);
    await page.getByTestId('view3d-labels').click();
    await expect.poll(() => v3(page, (v) => v.labels())).toEqual(['T1 · Ana', 'T2 · Luis', 'T3']);
  });

  test('skin tone and hair are fixed per performer and varied across the band', async ({ page }) => {
    await openProject(page, 'field', 'Looks');
    await addPerformers(page, 24, 'trumpet');
    await open3d(page);
    const ids = (await state(page)).performers.map((p) => p.id);
    const read = () =>
      page.evaluate(
        (list) =>
          list.map((i) => {
            const p = (window as unknown as { __view3d: V3 }).__view3d.pose(i)!;
            return [p.skin, p.hair];
          }),
        ids,
      );
    const a = await read();
    expect(new Set(a.map((x) => x[0])).size).toBeGreaterThanOrEqual(3);
    expect(a.some((x) => x[1] >= 0)).toBe(true);
    expect(a.some((x) => x[1] < 0)).toBe(true);
    await page.getByTestId('view3d-close').click();
    await open3d(page);
    expect(await read()).toEqual(a); // same after reopening
  });
});

test.describe('performance while playing', () => {
  test('the flat canvas is not drawn while the 3D view covers it, and comes back on close', async ({
    page,
  }) => {
    await openProject(page, 'field', 'Perf2D');
    await addPerformers(page, 8);
    await page.getByTestId('set-add').click();
    const s = await state(page);
    await moveTo(page, s.performers[0].id, { x: s.positions[s.performers[0].id].x + 15, y: 12 });
    const perf = () =>
      page.evaluate(() =>
        (window as unknown as { __compas: { perf(): { frames: number } } }).__compas.perf(),
      );
    // flat view playing: it draws every frame
    await perf();
    await page.getByTestId('play').click();
    await page.waitForTimeout(1200);
    const flat = (await perf()).frames;
    expect(flat).toBeGreaterThan(10);
    await page.getByTestId('play').click();
    // 3D view playing: the flat canvas stays idle
    await open3d(page);
    await perf();
    const t0 = (await state(page)).time;
    await page.getByTestId('play').click();
    await page.waitForTimeout(1500);
    const f0 = await v3(page, (v) => v.frames());
    expect((await perf()).frames).toBeLessThanOrEqual(2);
    expect(await v3(page, (v) => v.frames())).toBeGreaterThan(f0 - 1);
    expect((await state(page)).time).toBeGreaterThan(t0);
    await page.getByTestId('play').click();
    // closing it: the flat canvas draws again straight away
    await perf();
    await page.getByTestId('view3d-close').click();
    await expect.poll(async () => (await perf()).frames, { timeout: 3000 }).toBeGreaterThan(0);
  });
});
