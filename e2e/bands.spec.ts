import { expect, test, type Locator, type Page } from '@playwright/test';
import { Finger, state } from './helpers';
import { WAV, audio, openMusic, closeSheet } from './music';
import { readFileSync } from 'node:fs';

/** A short mono 16-bit WAV (a quiet tone) generated on the fly: the "second piece". */
function makeWav(seconds: number, rate = 8000): Buffer {
  const n = seconds * rate;
  const data = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++)
    data.writeInt16LE(Math.round(4000 * Math.sin((2 * Math.PI * 440 * i) / rate)), i * 2);
  const head = Buffer.alloc(44);
  head.write('RIFF', 0);
  head.writeUInt32LE(36 + data.length, 4);
  head.write('WAVEfmt ', 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(rate, 24);
  head.writeUInt32LE(rate * 2, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write('data', 36);
  head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
}
const WAV2 = { name: 'segunda.wav', mimeType: 'audio/wav', buffer: makeWav(3) };

const opfsFiles = (page: Page) =>
  page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const d = await root.getDirectoryHandle('compas-files', { create: true });
    const out: string[] = [];
    // @ts-expect-error async iterator of directory handles
    for await (const k of d.keys()) out.push(k as string);
    return out.filter((n) => n.startsWith('audio-')).sort();
  });

const storedProjects = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<
        {
          name: string;
          music?: { audioId?: string; offset: number; segments: { bpm: number }[] };
          performers: { label: string; section?: string; name?: string }[];
          sections: { id: string }[];
          bandId?: string;
        }[]
      >((resolve, reject) => {
        const r = indexedDB.open('compas');
        r.onerror = () => reject(r.error);
        r.onsuccess = () => {
          const q = r.result.transaction('projects').objectStore('projects').getAll();
          q.onsuccess = () => resolve(q.result);
        };
      }),
  );

test.describe('bands', () => {
  let finger: Finger | undefined;
  test.beforeEach(async ({ page, isMobile }) => {
    await page.goto('/compas/app/');
    await page.evaluate(() => localStorage.setItem('compas.lang', 'es'));
    await page.reload();
    finger = isMobile ? new Finger(page, await page.context().newCDPSession(page)) : undefined;
  });
  /** A real touch on phones, a click on desktop. */
  async function press(page: Page, loc: Locator) {
    await loc.scrollIntoViewIfNeeded();
    if (!finger) return loc.click();
    const b = (await loc.boundingBox())!;
    expect(b.width).toBeGreaterThanOrEqual(44);
    expect(b.height).toBeGreaterThanOrEqual(44);
    await finger.tap({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
  }

  async function newBand(
    page: Page,
    name: string,
    counts: [string, number][],
    pieces: (string | { name: string; mimeType: string; buffer: Buffer })[] = [],
  ) {
    await page.getByTestId('nav-bands').click();
    await page.getByTestId('band-new').click();
    await expect(page.getByTestId('band-editor')).toBeVisible();
    await page.getByTestId('band-name').fill(name);
    await page.getByTestId('band-name').blur();
    for (const [inst, n] of counts) {
      await page.getByTestId('entry-add-select').selectOption(inst);
      await press(page, page.getByTestId('entry-add'));
      const row = page.getByTestId('band-entry').last();
      await expect(row.getByTestId('entry-count')).toHaveValue('1');
      for (let i = 1; i < n; i++) await press(page, row.getByTestId('entry-inc'));
      await expect(row.getByTestId('entry-count')).toHaveValue(String(n));
    }
    for (const p of pieces) {
      const before = await page.getByTestId('piece-item').count();
      await page.getByTestId('piece-file').setInputFiles(p);
      await expect(page.getByTestId('piece-item')).toHaveCount(before + 1);
    }
  }
  const NGL: [string, number][] = [
    ['trumpet', 4],
    ['trombone', 4],
    ['tuba', 2],
    ['snare', 3],
  ];

  test('create band NGL with 2 pieces and a choreography from band + piece', async ({ page }) => {
    await page.getByTestId('nav-bands').click();
    await expect(page.getByTestId('bands-empty')).toContainText('NGL');
    await newBand(page, 'NGL', NGL, [WAV, WAV2]);
    await expect(page.getByTestId('band-total')).toContainText('13');
    await expect(page.getByTestId('piece-title').first()).toHaveValue('click-120');
    await expect(page.getByTestId('piece-item').first()).toContainText('0:20');
    // set the tempo of the second piece
    const second = page.getByTestId('piece-item').nth(1);
    await second.locator('summary').click();
    await second.getByTestId('piece-bpm').fill('90');
    await second.getByTestId('piece-bpm').blur();
    const files = await opfsFiles(page);
    expect(files).toHaveLength(2);

    await page.reload();
    await expect(page.getByTestId('band-total')).toContainText('13');
    await page.getByTestId('band-back').click();
    await expect(page.getByTestId('band-item')).toContainText('13 músicos');

    // choreography from band + first piece
    await page.getByTestId('nav-home').click();
    await page.getByTestId('new-project').click();
    await page.getByTestId('name-input').fill('Desfile NGL');
    await page.getByTestId('create-band').selectOption({ label: 'NGL (13)' });
    await page.getByTestId('create-piece').selectOption({ label: 'click-120' });
    await page.getByTestId('create-submit').click();
    await expect(page.getByTestId('venue-canvas')).toBeVisible();
    await page.waitForFunction(() => '__compas' in window);
    const s = await state(page);
    expect(s.performers).toHaveLength(13);
    const count = (re: RegExp) => s.performers.filter((p) => re.test(p.label)).length;
    expect(count(/^T\d+$/)).toBe(4);
    expect(count(/^TB\d+$/)).toBe(4);
    expect(count(/^TU\d+$/)).toBe(2);
    expect(count(/^R\d+$/)).toBe(3);
    // no two performers on the same spot
    const pts = Object.values(s.positions);
    expect(new Set(pts.map((p) => `${p.x},${p.y}`)).size).toBe(13);
    // audio of the piece plays and the tempo map matches
    await expect.poll(async () => (await audio(page)).ready).toBe(true);
    expect((await audio(page)).duration).toBeCloseTo(20, 0);
    const [proj] = await storedProjects(page);
    expect(proj.music?.audioId).toBe(files.find((f) => f === proj.music?.audioId));
    expect(proj.music?.segments[0].bpm).toBe(120);
    expect(files).toContain(proj.music!.audioId);
    await page.getByTestId('set-add').click(); // playing needs two sets
    await page.getByTestId('play').click();
    await expect.poll(async () => (await audio(page)).currentTime).toBeGreaterThan(0.2);
    await page.getByTestId('play').click();
    // still one copy of each audio file
    expect(await opfsFiles(page)).toEqual(files);
  });

  test('without a band the manual flow is unchanged', async ({ page }) => {
    await newBand(page, 'NGL', [['trumpet', 2]]);
    await page.getByTestId('nav-home').click();
    await page.getByTestId('new-project').click();
    await page.getByTestId('name-input').fill('A mano');
    await expect(page.getByTestId('create-band')).toHaveValue('');
    await expect(page.getByTestId('create-piece')).toHaveCount(0);
    await page.getByTestId('create-submit').click();
    await expect(page.getByTestId('venue-canvas')).toBeVisible();
    await page.waitForFunction(() => '__compas' in window);
    expect((await state(page)).performers).toHaveLength(0);
    const [proj] = await storedProjects(page);
    expect(proj.music?.audioId).toBeUndefined();
    expect(proj.bandId).toBeUndefined();
  });

  test('deleting a project keeps the band audio; deleting an unused piece removes the file', async ({
    page,
  }) => {
    await newBand(page, 'NGL', [['trumpet', 2]], [WAV]);
    const files = await opfsFiles(page);
    expect(files).toHaveLength(1);
    await page.getByTestId('nav-home').click();
    await page.getByTestId('new-project').click();
    await page.getByTestId('create-band').selectOption({ label: 'NGL (2)' });
    await page.getByTestId('create-piece').selectOption({ label: 'click-120' });
    await page.getByTestId('create-submit').click();
    await page.waitForFunction(() => '__compas' in window);
    await page.goto('/compas/app/#/');
    await page.getByTestId('project-menu').click();
    await page.getByTestId('delete').click();
    await page.getByTestId('confirm-delete').click();
    await expect(page.getByTestId('empty')).toBeVisible();
    expect(await opfsFiles(page)).toEqual(files);
    // the piece is not used by any project: deleting it removes the file
    await page.getByTestId('nav-bands').click();
    await page.getByTestId('band-item').click();
    await page.getByTestId('piece-remove').click();
    await page.getByTestId('piece-confirm-delete').click();
    await expect(page.getByTestId('piece-item')).toHaveCount(0);
    await expect.poll(() => opfsFiles(page)).toEqual([]);
  });

  test('a piece used by a project keeps its file when the piece is removed', async ({ page }) => {
    await newBand(page, 'NGL', [['trumpet', 2]], [WAV]);
    await page.getByTestId('nav-home').click();
    await page.getByTestId('new-project').click();
    await page.getByTestId('create-band').selectOption({ label: 'NGL (2)' });
    await page.getByTestId('create-piece').selectOption({ label: 'click-120' });
    await page.getByTestId('create-submit').click();
    await page.waitForFunction(() => '__compas' in window);
    await page.goto('/compas/app/#/bands');
    await page.getByTestId('band-item').click();
    await page.getByTestId('piece-remove').click();
    await page.getByTestId('piece-confirm-delete').click();
    await expect(page.getByTestId('piece-item')).toHaveCount(0);
    expect(await opfsFiles(page)).toHaveLength(1);
  });

  test('apply Banda2 to an existing show: diff, add only, undo, opt-in removal', async ({ page }) => {
    await newBand(page, 'NGL', NGL);
    await newBand(page, 'Banda2', [
      ['trumpet', 3],
      ['trombone', 6],
    ]);
    await page.getByTestId('nav-home').click();
    await page.getByTestId('new-project').click();
    await page.getByTestId('name-input').fill('Show');
    await page.getByTestId('create-band').selectOption({ label: 'NGL (13)' });
    await page.getByTestId('create-submit').click();
    await page.waitForFunction(() => '__compas' in window);
    expect((await state(page)).performers).toHaveLength(13);

    await page.getByTestId('open-performers').click();
    await page.getByTestId('band-apply-open').click();
    await page.getByTestId('band-apply-pick').selectOption({ label: 'Banda2 (9)' });
    await expect(page.getByTestId('band-diff')).toHaveText('Agregar 2, quitar 0');
    await expect(page.getByTestId('band-diff-row')).toHaveCount(4);
    await press(page, page.getByTestId('band-apply-go'));
    await expect.poll(async () => (await state(page)).performers.length).toBe(15);
    const tb = (await state(page)).performers.filter((p) => /^TB\d+$/.test(p.label));
    expect(tb).toHaveLength(6);
    // one undo step brings back 13
    await page.getByTestId('sheet-close').click();
    await page.getByTestId('undo').click();
    await expect.poll(async () => (await state(page)).performers.length).toBe(13);
    // opt-in removal with confirmation
    await page.getByTestId('open-performers').click();
    await page.getByTestId('band-apply-open').click();
    await page.getByTestId('band-apply-pick').selectOption({ label: 'Banda2 (9)' });
    await press(page, page.locator('label.check').filter({ has: page.getByTestId('band-remove-extras') }));
    await expect(page.getByTestId('band-diff')).toHaveText('Agregar 2, quitar 6');
    await press(page, page.getByTestId('band-apply-go'));
    await expect(page.getByTestId('band-remove-confirm')).toBeVisible();
    expect((await state(page)).performers).toHaveLength(13); // nothing yet
    await press(page, page.getByTestId('band-apply-go'));
    await expect.poll(async () => (await state(page)).performers.length).toBe(9);
  });

  test('opening "Aplicar banda" brings the diff into view (no scrolling on a phone)', async ({ page }) => {
    await newBand(page, 'NGL', NGL);
    await newBand(page, 'Banda2', [
      ['trumpet', 3],
      ['trombone', 6],
    ]);
    await page.getByTestId('nav-home').click();
    await page.getByTestId('new-project').click();
    await page.getByTestId('name-input').fill('Show');
    await page.getByTestId('create-band').selectOption({ label: 'NGL (13)' });
    await page.getByTestId('create-submit').click();
    await page.waitForFunction(() => '__compas' in window);
    await page.getByTestId('open-performers').click();
    await page.getByTestId('band-apply-open').click();
    await expect(page.getByTestId('band-diff')).toBeVisible();
    const vh = page.viewportSize()!.height;
    await expect
      .poll(async () => {
        const b = await page.getByTestId('band-diff').boundingBox();
        return !!b && b.y >= 0 && b.y + b.height <= vh;
      })
      .toBe(true);
    await expect
      .poll(async () => {
        const b = await page.getByTestId('band-apply-go').boundingBox();
        return !!b && b.y >= 0 && b.y + b.height <= vh;
      })
      .toBe(true);
  });

  test('save a project as band, member names reach the sheet, reload persists', async ({ page }) => {
    await newBand(page, 'NGL', [
      ['trumpet', 2],
      ['tuba', 1],
    ]);
    // names for the trumpets
    await page.getByTestId('band-members').locator('summary').click();
    await page.getByTestId('members-for').selectOption('trumpet');
    await page.getByTestId('members-text').fill('Ana\nLuis');
    await press(page, page.getByTestId('members-assign'));
    await expect(page.getByTestId('band-members')).toContainText('T1 · Ana');
    await page.getByTestId('nav-home').click();
    await page.getByTestId('new-project').click();
    await page.getByTestId('name-input').fill('Con nombres');
    await page.getByTestId('create-band').selectOption({ index: 1 });
    await page.getByTestId('create-submit').click();
    await page.waitForFunction(() => '__compas' in window);
    await page.getByTestId('open-performers').click();
    await expect(page.getByTestId('perf-person').first()).toHaveText('Ana');
    // save as a new band
    await page.getByTestId('band-save-open').click();
    await page.getByTestId('band-save-name').fill('Copia NGL');
    await page.getByTestId('band-save-go').click();
    await expect(page.getByTestId('band-panel-note')).toContainText('Copia NGL');
    await page.goto('/compas/app/#/bands');
    await page.reload();
    await expect(page.getByTestId('band-item')).toHaveCount(2);
    await expect(page.getByTestId('bands-page')).toContainText('Copia NGL');
    // the sheet shows "T1 · Ana"
    const [proj] = await storedProjects(page);
    expect(proj.performers.find((p) => p.label === 'T1')?.name).toBe('Ana');
    await page.goto(`/compas/app/#/p/${(proj as unknown as { id: string }).id}/sheet`);
    await expect(page.getByTestId('sheet-label')).toBeVisible();
  });

  test('export and import a .compasband with audio', async ({ page }) => {
    await newBand(page, 'NGL', [['trumpet', 2]], [WAV]);
    await page.getByTestId('band-back').click();
    await page.getByTestId('band-menu').click();
    const dl = page.waitForEvent('download');
    await page.getByTestId('band-export').click();
    await expect(page.getByTestId('band-export-audio')).toBeChecked();
    await page.getByTestId('band-export-go').click();
    const download = await dl;
    expect(download.suggestedFilename()).toBe('NGL.compasband');
    const path = await download.path();
    const bytes = readFileSync(path);
    expect(bytes.length).toBeGreaterThan(20_000);
    // delete the band, then import the file
    await page.getByTestId('band-menu').click();
    await page.getByTestId('band-delete').click();
    await page.getByTestId('band-confirm-delete').click();
    await expect(page.getByTestId('bands-empty')).toBeVisible();
    await expect.poll(() => opfsFiles(page)).toEqual([]);
    await page
      .getByTestId('band-import-file')
      .setInputFiles({ name: 'NGL.compasband', mimeType: 'application/zip', buffer: bytes });
    await expect(page.getByTestId('band-item')).toHaveCount(1);
    await expect.poll(() => opfsFiles(page)).toHaveLength(1);
    await expect(page.getByTestId('band-item')).toContainText('1 obras');
    // importing again changes nothing
    await page
      .getByTestId('band-import-file')
      .setInputFiles({ name: 'NGL.compasband', mimeType: 'application/zip', buffer: bytes });
    await expect(page.getByTestId('band-note')).toContainText('ya está');
    await expect(page.getByTestId('band-item')).toHaveCount(1);
    // garbage is refused
    await page
      .getByTestId('band-import-file')
      .setInputFiles({ name: 'x.compasband', mimeType: 'application/zip', buffer: Buffer.from('nope') });
    await expect(page.getByTestId('band-note')).toContainText('No se pudo');
  });

  test('use a band piece from the Music sheet and save a project piece into a band', async ({ page }) => {
    await newBand(page, 'NGL', [['trumpet', 2]], [WAV]);
    await page.getByTestId('nav-home').click();
    await page.getByTestId('new-project').click();
    await page.getByTestId('name-input').fill('Manual');
    await page.getByTestId('create-submit').click();
    await page.waitForFunction(() => '__compas' in window);
    await openMusic(page);
    await page.getByTestId('piece-use-open').click();
    await page.getByTestId('piece-use-go').click();
    await expect(page.getByTestId('music-name')).toHaveText('click-120.wav');
    await expect.poll(async () => (await audio(page)).ready).toBe(true);
    // replacing the audio in the project detaches it: the band keeps its file
    const bandFiles = await opfsFiles(page);
    await page.getByTestId('music-file').setInputFiles(WAV2);
    await expect(page.getByTestId('music-name')).toHaveText('segunda.wav');
    await expect.poll(async () => (await opfsFiles(page)).length).toBe(2);
    expect(await opfsFiles(page)).toEqual(expect.arrayContaining(bandFiles));
    // save the project's own audio as a piece
    await page.getByTestId('piece-save-open').click();
    await page.getByTestId('piece-save-title').fill('Segunda');
    await page.getByTestId('piece-save-go').click();
    await expect(page.getByTestId('piece-note')).toContainText('NGL');
    await closeSheet(page);
    await page.goto('/compas/app/#/bands');
    await page.getByTestId('band-item').click();
    await expect(page.getByTestId('piece-item')).toHaveCount(2);
    expect(await opfsFiles(page)).toHaveLength(2); // shared, not copied
  });

  test('duplicating a project shares the band audio (one file, kept until the last user goes)', async ({
    page,
  }) => {
    await newBand(page, 'NGL', [['trumpet', 2]], [WAV]);
    for (const n of ['Uno', 'Dos']) {
      await page.goto('/compas/app/#/');
      await page.getByTestId('new-project').click();
      await page.getByTestId('name-input').fill(n);
      await page.getByTestId('create-band').selectOption({ label: 'NGL (2)' });
      await page.getByTestId('create-piece').selectOption({ label: 'click-120' });
      await page.getByTestId('create-submit').click();
      await page.waitForFunction(() => '__compas' in window);
    }
    await page.goto('/compas/app/#/');
    await page.getByTestId('project-item').first().getByTestId('project-menu').click();
    await page.getByTestId('duplicate').click();
    await expect(page.getByTestId('project-item')).toHaveCount(3);
    const ids = new Set((await storedProjects(page)).map((p) => p.music?.audioId));
    expect(ids.size).toBe(1);
    expect(await opfsFiles(page)).toHaveLength(1);
    for (let i = 0; i < 3; i++) {
      await page.getByTestId('project-item').first().getByTestId('project-menu').click();
      await page.getByTestId('delete').click();
      await page.getByTestId('confirm-delete').click();
      await expect(page.getByTestId('project-item')).toHaveCount(2 - i);
    }
    // the band piece still holds the file
    expect(await opfsFiles(page)).toHaveLength(1);
  });

  test('tap tempo sets the BPM of a piece', async ({ page }) => {
    await newBand(page, 'NGL', [['trumpet', 1]], [WAV]);
    const item = page.getByTestId('piece-item').first();
    await item.locator('summary').click();
    for (let i = 0; i < 6; i++) {
      await press(page, item.getByTestId('piece-tap'));
      await page.waitForTimeout(500);
    }
    await expect(item.getByTestId('piece-tap-result')).toContainText('BPM');
    await press(page, item.getByTestId('piece-tap-apply'));
    await expect(item.getByTestId('piece-bpm')).not.toHaveValue('120');
  });

  test('a hostile band file keeps no __proto__ ids', async ({ page }) => {
    await page.getByTestId('nav-bands').click();
    const evil = JSON.stringify({
      bands: [
        JSON.parse('{"id":"__proto__","name":"Evil","entries":[{"instrument":"__proto__","count":3}]}'),
      ],
    });
    await page
      .getByTestId('band-import-file')
      .setInputFiles({ name: 'e.json', mimeType: 'application/json', buffer: Buffer.from(evil) });
    await expect(page.getByTestId('band-item')).toContainText('Evil');
    const bands = await page.evaluate(
      () =>
        new Promise<{ id: string; entries: unknown[] }[]>((res) => {
          const r = indexedDB.open('compas');
          r.onsuccess = () => {
            const q = r.result.transaction('bands').objectStore('bands').getAll();
            q.onsuccess = () => res(q.result);
          };
        }),
    );
    expect(bands[0].id).not.toBe('__proto__');
    expect(bands[0].entries).toHaveLength(0);
  });

  test('upgrade from a DB v3 keeps existing projects', async ({ page }) => {
    await page.goto('/compas/');
    await page.evaluate(
      () =>
        new Promise<void>((resolve, reject) => {
          const r = indexedDB.deleteDatabase('compas');
          r.onsuccess = () => {
            const o = indexedDB.open('compas', 3);
            o.onupgradeneeded = () => {
              const d = o.result;
              d.createObjectStore('projects', { keyPath: 'id' }).createIndex('by-updated', 'updatedAt');
              d.createObjectStore('blobs');
              d.createObjectStore('peaks');
              d.createObjectStore('templates', { keyPath: 'id' });
            };
            o.onsuccess = () => {
              const db = o.result;
              const tx = db.transaction(['projects', 'templates'], 'readwrite');
              tx.objectStore('projects').put({
                schemaVersion: 4,
                id: 'old-1',
                name: 'Show viejo',
                createdAt: 1,
                updatedAt: 2,
                venue: { type: 'street', width: 16, length: 400 },
                sections: [{ id: 'trumpet', name: 'Trompeta', prefix: 'T', color: '#ff5a5f' }],
                performers: [
                  { id: 'a', label: 'T1', instrument: 'trumpet', section: 'trumpet', color: '#ff5a5f' },
                ],
                sets: [{ id: 's1', name: 'Set 1', counts: 16, hold: 0, positions: { a: { x: 10, y: 5 } } }],
                music: {
                  offset: 0,
                  countUnit: 1,
                  segments: [{ startMeasure: 1, bpm: 120, beatsPerMeasure: 4 }],
                },
                settings: {
                  showGrid: true,
                  snap: 'step',
                  showGhost: true,
                  showPaths: true,
                  tempo: 120,
                  easing: 'none',
                },
              });
              tx.objectStore('templates').put({
                id: 't1',
                name: 'Mi forma',
                points: [
                  { x: 0, y: 0 },
                  { x: 1, y: 1 },
                ],
                aspect: 1,
                group: 'custom',
                createdAt: 1,
              });
              tx.oncomplete = () => {
                db.close();
                resolve();
              };
              tx.onerror = () => reject(tx.error);
            };
            o.onerror = () => reject(o.error);
          };
        }),
    );
    await page.goto('/compas/app/');
    await expect(page.getByTestId('project-item')).toContainText('Show viejo');
    const version = await page.evaluate(
      () =>
        new Promise<number>((res) => {
          const r = indexedDB.open('compas');
          r.onsuccess = () => res(r.result.version);
        }),
    );
    expect(version).toBe(5);
    await page.getByTestId('nav-bands').click();
    await expect(page.getByTestId('bands-empty')).toBeVisible();
    await page.getByTestId('project-item').count();
    await page.getByTestId('nav-home').click();
    await page.getByTestId('project-item').click();
    await page.waitForFunction(() => '__compas' in window);
    expect((await state(page)).performers).toHaveLength(1);
  });
});
