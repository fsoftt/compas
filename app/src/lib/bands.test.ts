import { describe, expect, it } from 'vitest';
import {
  MAX_BAND_TOTAL,
  applyBandCommand,
  bandFromProject,
  bandTotal,
  diffBand,
  emptyBand,
  growToMembers,
  mergeBandLists,
  parseNames,
  projectFromBand,
  sanitizeBands,
  type Band,
} from './bands';
import { defaultVenue, venueSize } from './model';
import { decodeShare, encodeShare } from './shareCodec';
import { performerTitle } from './sheets';

const nameOf = (id: string) =>
  ({ trumpet: 'Trompeta', trombone: 'Trombón', tuba: 'Tuba', snare: 'Redoblante' })[id] ?? id;

const ngl = (): Band => ({
  ...emptyBand('NGL'),
  entries: [
    { instrument: 'trumpet', count: 4 },
    { instrument: 'trombone', count: 4 },
    { instrument: 'tuba', count: 2 },
    { instrument: 'snare', count: 3 },
  ],
});

describe('band sanitizer', () => {
  it('never keeps object-special names as ids or instruments', () => {
    const [b] = sanitizeBands([
      JSON.parse(
        '{"id":"__proto__","name":"X","entries":[{"instrument":"__proto__","count":5},{"instrument":"tuba","count":2}],"pieces":[{"id":"constructor","title":"t","audioId":"__proto__"}]}',
      ),
    ]);
    expect(b.id).not.toBe('__proto__');
    expect(b.entries.map((e) => e.instrument)).toEqual(['tuba']);
    expect(b.pieces![0].id).not.toBe('constructor');
    expect(b.pieces![0].audioId).toBeUndefined();
  });
  it('caps the total, clips strings and drops junk', () => {
    const [b] = sanitizeBands([
      {
        id: 'x',
        name: 'N'.repeat(500),
        entries: [
          { instrument: 'trumpet', count: 1e9, color: 'red', prefix: 'TOOLONG' },
          { instrument: 'tuba', count: 50 },
          { instrument: 'tuba', count: 5 },
          { instrument: '', count: 3 },
          null,
        ],
        members: [{ name: 'Ana', instrument: 'trumpet' }, { name: '', instrument: 'tuba' }, 5],
      },
    ]);
    expect(b.name.length).toBe(80);
    expect(bandTotal(b)).toBeLessThanOrEqual(MAX_BAND_TOTAL);
    expect(b.entries.map((e) => e.instrument)).toEqual(['trumpet', 'tuba']);
    expect(b.entries[0].color).toBeUndefined();
    expect(b.entries[0].prefix).toBe('TOOL');
    expect(b.members).toEqual([{ name: 'Ana', instrument: 'trumpet' }]);
  });
  it('survives garbage and prototype keys', () => {
    expect(sanitizeBands('x')).toEqual([]);
    expect(sanitizeBands([1, null, 'a'])).toEqual([]);
    const raw = JSON.parse(
      '[{"id":"a","name":"B","__proto__":{"polluted":1},"entries":[{"instrument":"tuba","count":2,"__proto__":{"x":1}}]}]',
    );
    const out = sanitizeBands(raw);
    expect(out[0].entries[0]).toEqual({ instrument: 'tuba', count: 2 });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
  it('rejects unsafe ids by generating new ones', () => {
    const [b] = sanitizeBands([{ id: '../../x', name: 'a', entries: [] }]);
    expect(b.id).not.toContain('..');
  });
  it('cleans pieces: tempo map and audio info', () => {
    const [b] = sanitizeBands([
      {
        id: 'a',
        name: 'a',
        entries: [],
        pieces: [
          {
            id: 'p1',
            title: 'Marcha',
            audioId: 'audio-1',
            audio: { name: 'a.wav', size: 3, duration: 5, type: 'audio/wav' },
            music: {
              offset: -4,
              countUnit: 3,
              segments: [{ startMeasure: 1, bpm: 9999, beatsPerMeasure: 4 }],
            },
          },
          { id: 'p1', title: 'dup' },
          'bad',
        ],
      },
    ]);
    expect(b.pieces).toHaveLength(1);
    expect(b.pieces![0].music).toMatchObject({ offset: 0, countUnit: 1 });
    expect(b.pieces![0].music.segments[0].bpm).toBe(300);
  });
});

describe('project from band', () => {
  it('creates sections, labels and non-overlapping blocks', () => {
    const p = projectFromBand(ngl(), 'Show', defaultVenue('street'), nameOf);
    expect(p.performers).toHaveLength(13);
    expect(p.sections.map((s) => s.id)).toEqual(['trumpet', 'trombone', 'tuba', 'snare']);
    const per = (s: string) => p.performers.filter((x) => x.section === s);
    expect(per('trumpet').map((x) => x.label)).toEqual(['T1', 'T2', 'T3', 'T4']);
    expect(per('trombone')).toHaveLength(4);
    expect(per('tuba').map((x) => x.label)).toEqual(['TU1', 'TU2']);
    expect(per('snare')).toHaveLength(3);
    const pts = p.performers.map((x) => p.sets[0].positions[x.id]);
    const { w, h } = venueSize(p.venue);
    for (let i = 0; i < pts.length; i++) {
      expect(pts[i].x).toBeGreaterThanOrEqual(0);
      expect(pts[i].x).toBeLessThanOrEqual(w);
      expect(pts[i].y).toBeLessThanOrEqual(h);
      for (let j = i + 1; j < pts.length; j++)
        expect(Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y)).toBeGreaterThanOrEqual(2 - 1e-9);
    }
    expect(p.bandId).toBeDefined();
  });
  it('member names become performer names and labels', () => {
    const b = ngl();
    b.members = [
      { name: 'Ana', instrument: 'trumpet' },
      { name: 'Luis', label: 'LT', instrument: 'trumpet' },
      { name: 'Marta', instrument: 'tuba' },
    ];
    const p = projectFromBand(b, 'S', defaultVenue('field'), nameOf);
    const t = p.performers.filter((x) => x.section === 'trumpet');
    expect(t[0]).toMatchObject({ label: 'T1', name: 'Ana' });
    expect(t[1]).toMatchObject({ label: 'LT', name: 'Luis' });
    expect(t[2].name).toBeUndefined();
    expect(performerTitle(t[0])).toBe('T1 · Ana');
    expect(performerTitle(t[2])).toBe('T3');
    // names flow through share links (when names are kept)
    const back = decodeShare(encodeShare(p)).project;
    expect(back.performers.find((x) => x.label === 'LT')?.name).toBe('Luis');
    expect(decodeShare(encodeShare(p, { names: false })).project.performers.every((x) => !x.name)).toBe(true);
  });
  it('growToMembers raises counts to fit names; parseNames', () => {
    const b = {
      ...ngl(),
      members: Array.from({ length: 6 }, (_, i) => ({ name: `n${i}`, instrument: 'tuba' })),
    };
    expect(growToMembers(b).entries.find((e) => e.instrument === 'tuba')?.count).toBe(6);
    expect(parseNames(' Ana \r\n\n Luis\n')).toEqual(['Ana', 'Luis']);
  });
  it('a piece copies tempo and shares the audio id', () => {
    const b = ngl();
    const piece = {
      id: 'pc',
      title: 'M',
      audioId: 'audio-shared',
      audio: { name: 'm.wav', size: 1, duration: 4, type: 'audio/wav' },
      music: {
        offset: 1.5,
        countUnit: 0.5 as const,
        segments: [{ startMeasure: 1, bpm: 96, beatsPerMeasure: 3 }],
      },
    };
    const p = projectFromBand(b, 'S', defaultVenue('street'), nameOf, piece);
    expect(p.music?.audioId).toBe('audio-shared');
    expect(p.music).toMatchObject({ offset: 1.5, countUnit: 0.5 });
    expect(p.music?.segments[0].bpm).toBe(96);
    expect(p.settings.tempo).toBe(96);
    // the project owns a copy of the tempo map, not a reference
    p.music!.segments[0].bpm = 100;
    expect(piece.music.segments[0].bpm).toBe(96);
  });
});

describe('apply band', () => {
  const banda2: Band = {
    ...emptyBand('Banda2'),
    entries: [
      { instrument: 'trumpet', count: 3 },
      { instrument: 'trombone', count: 6 },
    ],
  };
  it('diff counts adds and extras', () => {
    const p = projectFromBand(ngl(), 'S', defaultVenue('street'), nameOf);
    const d = diffBand(p, banda2);
    expect(d.rows.find((r) => r.instrument === 'trumpet')).toMatchObject({
      have: 4,
      want: 3,
      add: 0,
      remove: 1,
    });
    expect(d.rows.find((r) => r.instrument === 'trombone')).toMatchObject({ add: 2, remove: 0 });
    expect(d.rows.find((r) => r.instrument === 'tuba')).toMatchObject({ want: 0, remove: 2 });
    expect(d.addTotal).toBe(2);
    expect(d.removeTotal).toBe(1 + 2 + 3);
  });
  it('adds only by default, in one undo step', () => {
    const p = projectFromBand(ngl(), 'S', defaultVenue('street'), nameOf);
    const before = structuredClone(p);
    const cmd = applyBandCommand(banda2, nameOf);
    cmd.apply(p);
    expect(p.performers).toHaveLength(15);
    expect(p.performers.filter((x) => x.section === 'trombone')).toHaveLength(6);
    expect(p.performers.filter((x) => x.section === 'trumpet')).toHaveLength(4);
    expect(p.performers.filter((x) => x.section === 'trombone').map((x) => x.label)).toEqual([
      'TB1',
      'TB2',
      'TB3',
      'TB4',
      'TB5',
      'TB6',
    ]);
    const pts = p.performers.map((x) => p.sets[0].positions[x.id]);
    for (let i = 0; i < pts.length; i++)
      for (let j = i + 1; j < pts.length; j++)
        expect(Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y)).toBeGreaterThanOrEqual(2 - 1e-9);
    cmd.revert(p);
    expect(p).toEqual(before);
  });
  it('removes extras only when asked, and undoes', () => {
    const p = projectFromBand(ngl(), 'S', defaultVenue('street'), nameOf);
    const before = structuredClone(p);
    const cmd = applyBandCommand(banda2, nameOf, { removeExtras: true });
    cmd.apply(p);
    expect(p.performers.filter((x) => x.section === 'trumpet').map((x) => x.label)).toEqual([
      'T1',
      'T2',
      'T3',
    ]);
    expect(p.performers.filter((x) => x.section === 'trombone')).toHaveLength(6);
    expect(p.sections.map((s) => s.id)).toEqual(['trumpet', 'trombone']);
    expect(p.performers).toHaveLength(9);
    for (const s of p.sets) expect(Object.keys(s.positions)).toHaveLength(9);
    cmd.revert(p);
    expect(p).toEqual(before);
  });
  it('creates missing sections and sets names on spots without one', () => {
    const p = projectFromBand(
      { ...emptyBand('x'), entries: [{ instrument: 'tuba', count: 1 }] },
      'S',
      defaultVenue('stage'),
      nameOf,
    );
    const b: Band = {
      ...emptyBand('y'),
      entries: [
        { instrument: 'tuba', count: 2 },
        { instrument: 'trumpet', count: 1 },
      ],
      members: [
        { name: 'Marta', instrument: 'tuba' },
        { name: 'Pepe', instrument: 'tuba' },
      ],
    };
    applyBandCommand(b, nameOf).apply(p);
    expect(p.sections.map((s) => s.id)).toEqual(['tuba', 'trumpet']);
    expect(p.performers.filter((x) => x.section === 'tuba').map((x) => x.name)).toEqual(['Marta', 'Pepe']);
  });
});

describe('save as band and merge', () => {
  it('bandFromProject mirrors sections, counts and names', () => {
    const p = projectFromBand(ngl(), 'S', defaultVenue('street'), nameOf);
    p.performers[0].name = 'Ana';
    const b = bandFromProject(p, 'Copia');
    expect(b.entries.map((e) => [e.instrument, e.count])).toEqual([
      ['trumpet', 4],
      ['trombone', 4],
      ['tuba', 2],
      ['snare', 3],
    ]);
    expect(b.members).toEqual([{ name: 'Ana', instrument: 'trumpet' }]);
    expect(bandTotal(b)).toBe(13);
  });
  it('dedupes by id and name', () => {
    const a = ngl();
    const same = { ...ngl(), id: 'other', name: ' ngl ' };
    const fresh = { ...ngl(), id: 'new', name: 'Otra' };
    const { add, remap } = mergeBandLists([a], [a, same, fresh]);
    expect(add.map((b) => b.id)).toEqual(['new']);
    expect(remap).toEqual({ other: a.id });
  });
});
