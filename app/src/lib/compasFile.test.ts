import { describe, expect, it } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import {
  exportName,
  ImportError,
  packCompas,
  projectJson,
  unpackCompas,
  validateProject,
  FORMAT,
} from './compasFile';
import { createProject, defaultVenue, newSet, SCHEMA_VERSION, type Project } from './model';

function make(): Project {
  const p = createProject('Ñandú ¡Hola!', defaultVenue('field'));
  p.performers = [{ id: 'a', label: 'T1', color: '#f00', section: 'trumpet', instrument: 'trumpet' }];
  p.sections = [{ id: 'trumpet', name: 'Trompetas', prefix: 'T', color: '#f00' }];
  const s2 = newSet('Dos', 12);
  p.sets = [p.sets[0], s2];
  p.sets[0].positions = { a: { x: 10, y: 10 } };
  s2.positions = { a: { x: 30, y: 12, path: 'curve', ctrl: { x: 20, y: 30 } } };
  p.music!.offset = 1.25;
  p.music!.playIntro = true;
  p.music!.audio = { name: 'song.mp3', size: 4, duration: 3, type: 'audio/mpeg' };
  return p;
}
const rt = (b: Uint8Array) => unpackCompas(b);

describe('.compas: 3D facing', () => {
  it('round trips the facing of a position and the automatic switch', () => {
    const p = make();
    p.sets[1].positions.a.facing = 'front';
    p.settings.autoFacing = false;
    const out = rt(packCompas(p)).project;
    expect(out.sets[1].positions.a.facing).toBe('front');
    expect(out.settings.autoFacing).toBe(false);
    expect(out).toEqual(p);
  });
  it('a v4 file (no facing) opens with automatic facing on', () => {
    const p = JSON.parse(JSON.stringify(make())) as Project;
    p.schemaVersion = 4;
    delete (p.settings as { autoFacing?: boolean }).autoFacing;
    const out = validateProject(p);
    expect(out.schemaVersion).toBe(SCHEMA_VERSION);
    expect(out.settings.autoFacing).toBe(true);
    expect(out.sets[1].positions.a.facing).toBeUndefined();
  });
  it('drops a facing that is not one of the three', () => {
    const p = JSON.parse(JSON.stringify(make())) as Project;
    (p.sets[1].positions.a as unknown as { facing: unknown }).facing = 'sideways';
    (p.settings as unknown as { autoFacing: unknown }).autoFacing = 'yes';
    const out = validateProject(p);
    expect(out.sets[1].positions.a.facing).toBeUndefined();
    expect(out.settings.autoFacing).not.toBe('yes');
  });
});

describe('.compas round trip', () => {
  it('with audio: project and audio bytes come back equal', () => {
    const p = make();
    const audio = { name: 'song.mp3', type: 'audio/mpeg', bytes: new Uint8Array([1, 2, 3, 4, 255]) };
    const out = rt(packCompas(p, audio));
    expect(out.project).toEqual(p);
    expect(out.audio?.name).toBe('song.mp3');
    expect([...out.audio!.bytes]).toEqual([1, 2, 3, 4, 255]);
  });
  it('without audio', () => {
    const p = make();
    const out = rt(packCompas(p));
    expect(out.project).toEqual(p);
    expect(out.audio).toBeUndefined();
  });
  it('debug JSON carries the version', () => {
    const j = JSON.parse(projectJson(make()));
    expect(j).toMatchObject({ format: FORMAT, version: SCHEMA_VERSION });
  });
  it('file names are clean', () => {
    expect(exportName(make())).toBe('Nandu-Hola.compas');
    expect(exportName({ ...make(), name: '???' }, '.json')).toBe('compas.json');
  });
});

describe('import validation', () => {
  it('rejects things that are not a zip', () => {
    expect(() => rt(new Uint8Array([1, 2, 3, 4, 5, 6]))).toThrowError(ImportError);
    expect(() => rt(strToU8('hello world, not a zip'))).toThrow(/notZip/);
    expect(() => rt(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 9, 9, 9, 9]))).toThrow(/notZip/);
  });
  it('rejects a zip without project.json or with bad JSON', () => {
    expect(() => rt(zipSync({ 'other.txt': strToU8('x') }))).toThrow(/noProject/);
    expect(() => rt(zipSync({ 'project.json': strToU8('{nope') }))).toThrow(/badJson/);
  });
  it('rejects a wrong schema', () => {
    const bad = (project: unknown) =>
      zipSync({ 'project.json': strToU8(JSON.stringify({ format: FORMAT, version: 1, project })) });
    expect(() => rt(bad({ id: 'x' }))).toThrow(/schema/);
    expect(() => rt(bad({ ...make(), venue: { type: 'moon' } }))).toThrow(/schema/);
    expect(() => rt(bad({ ...make(), performers: [{ id: 1 }] }))).toThrow(/schema/);
    const nan = make();
    nan.sets[0].positions.a.x = 'a' as unknown as number;
    expect(() => rt(bad(nan))).toThrow(/schema/);
    expect(() => validateProject(null)).toThrow(/schema/);
  });
  it('rejects a file from a newer version', () => {
    const z = zipSync({
      'project.json': strToU8(JSON.stringify({ format: FORMAT, version: 99, project: make() })),
    });
    expect(() => rt(z)).toThrow(/newer/);
  });
  it('enforces size limits, also against zip bombs', () => {
    const limits = { maxFile: 1e6, maxUncompressed: 10_000, maxJson: 5_000, maxEntries: 4 };
    const big = packCompas(make(), { name: 'a.wav', type: 'audio/wav', bytes: new Uint8Array(20_000) });
    expect(() => unpackCompas(big, limits)).toThrow(/tooBig/);
    // compresses to a few bytes, inflates to 50 MB
    const bomb = zipSync({
      'project.json': strToU8(JSON.stringify({ project: make() })),
      'audio/x.wav': new Uint8Array(50_000_000),
    });
    expect(bomb.length).toBeLessThan(200_000);
    expect(() => unpackCompas(bomb)).not.toThrow(); // within the default cap
    expect(() => unpackCompas(bomb, { ...limits, maxUncompressed: 1_000_000 })).toThrow(/tooBig/);
    expect(() => unpackCompas(new Uint8Array(2000).fill(0x50), { ...limits, maxFile: 1000 })).toThrow(
      /tooBig/,
    );
    const many = zipSync(
      Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`audio/${i}.wav`, new Uint8Array(3)])),
    );
    expect(() => unpackCompas(many, limits)).toThrow(/tooMany/);
  });
  it('migrates an old version', () => {
    const old = {
      id: 'old',
      name: 'Viejo',
      venue: { type: 'stage', width: 48, depth: 32 },
      performers: [{ id: 'a', label: 'T1', color: '#fff', instrument: 'trumpet' }],
      sets: [{ id: 's1', name: 'Set 1', counts: 16, positions: { a: { x: 1, y: 2 } } }],
      settings: {},
      createdAt: 1,
      updatedAt: 2,
      schemaVersion: 1,
    };
    const z = zipSync({
      'project.json': strToU8(JSON.stringify({ format: FORMAT, version: 1, project: old })),
    });
    const out = rt(z).project;
    expect(out.schemaVersion).toBe(SCHEMA_VERSION);
    expect(out.music?.segments.length).toBe(1);
    expect(out.sets[0].hold).toBe(0);
    expect(out.sections.length).toBe(1);
    // a bare project (no wrapper) is accepted too
    expect(rt(zipSync({ 'project.json': strToU8(JSON.stringify(old)) })).project.id).toBe('old');
  });
});

describe('hostile projects', () => {
  const raw = () => JSON.parse(JSON.stringify(make())) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

  it('clamps counts and hold, so a huge number cannot freeze the editor', () => {
    const r = raw();
    r.sets[1].counts = 1e12;
    r.sets[1].hold = -5;
    r.sets[0].counts = 'abc';
    const p = validateProject(r);
    expect(p.sets[1].counts).toBe(999);
    expect(p.sets[1].hold).toBe(0);
    expect(p.sets[0].counts).toBe(16);
  });
  it('drops __proto__ / constructor keys at any depth and leaves Object.prototype alone', () => {
    const json = JSON.stringify(raw()).replace(
      '"settings":{',
      '"settings":{"__proto__":{"polluted":"yes"},"constructor":{"prototype":{"polluted2":1}},',
    );
    const p = validateProject(JSON.parse(json));
    expect(Object.hasOwn(p.settings, '__proto__')).toBe(false);
    expect(Object.hasOwn(p.settings, 'constructor')).toBe(false);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(({} as Record<string, unknown>).polluted2).toBeUndefined();
  });
  it('refuses absurd coordinates and repeated performer ids; drops a bad curve control', () => {
    let r = raw();
    r.sets[1].positions.a.x = 1e300;
    expect(() => validateProject(r)).toThrowError(ImportError);
    r = raw();
    r.performers.push({ ...r.performers[0] });
    expect(() => validateProject(r)).toThrowError(ImportError);
    r = raw();
    r.sets[1].positions.a.ctrl = { x: 'a', y: null };
    const p = validateProject(r);
    expect(p.sets[1].positions.a.ctrl).toBeUndefined();
    expect(p.sets[1].positions.a.path).toBeUndefined();
  });
  it('repairs a nonsense tempo map and trims giant names', () => {
    const r = raw();
    r.music.segments = [{ startMeasure: 1, bpm: 0, beatsPerMeasure: 0 }];
    r.music.offset = 'x';
    r.music.countUnit = 7;
    r.name = 'N'.repeat(5000);
    r.performers[0].label = 'L'.repeat(5000);
    const p = validateProject(r);
    expect(p.music!.segments[0].bpm).toBeGreaterThanOrEqual(20);
    expect(p.music!.segments[0].beatsPerMeasure).toBe(4);
    expect(p.music!.offset).toBe(0);
    expect(p.music!.countUnit).toBe(1);
    expect(p.name.length).toBe(200);
    expect(p.performers[0].label.length).toBe(60);
  });
});

describe('templates.json', () => {
  const tpl = (id: string, name: string) => ({
    id,
    name,
    points: [
      { x: 0, y: 0 },
      { x: 1, y: 1 },
    ],
    aspect: 1,
    group: 'custom' as const,
    createdAt: 5,
  });

  it('round trips and is absent when there are none', () => {
    const p = make();
    expect(rt(packCompas(p)).templates).toBeUndefined();
    const out = rt(packCompas(p, undefined, [tpl('t1', 'Mi forma')])).templates;
    expect(out).toHaveLength(1);
    expect(out![0]).toMatchObject({ id: 't1', name: 'Mi forma', group: 'custom' });
  });

  it('sanitizes: caps counts, clamps values, drops junk and a broken file never blocks the project', () => {
    const p = make();
    const many = Array.from({ length: 500 }, (_, i) => tpl(`t${i}`, 'x'));
    const evil = {
      id: 'e',
      name: 'n'.repeat(500),
      __proto__: { bad: 1 },
      strokes: [
        { pts: Array.from({ length: 5000 }, () => ({ x: 1e12, y: 'a' })) },
        { pts: [{ x: 1, y: 2 }] },
      ],
      aspect: -3,
      group: '<script>',
    };
    const junk = [1, null, { id: 5 }, evil, ...many];
    const files = {
      'project.json': strToU8(JSON.stringify({ format: FORMAT, version: SCHEMA_VERSION, project: p })),
      'templates.json': strToU8(JSON.stringify({ templates: junk })),
    };
    const u = unpackCompas(zipSync(files));
    expect(u.templates!.length).toBeLessThanOrEqual(200);
    const e = u.templates!.find((t) => t.id === 'e')!;
    expect(e.name.length).toBe(60);
    expect(e.group).toBe('custom');
    expect(e.aspect).toBe(1);
    expect(e.strokes).toEqual([{ pts: [{ x: 1, y: 2 }] }]);
    const bad = unpackCompas(zipSync({ ...files, 'templates.json': strToU8('{nope') }));
    expect(bad.project.name).toBe(p.name);
    expect(bad.templates).toBeUndefined();
  });
});
