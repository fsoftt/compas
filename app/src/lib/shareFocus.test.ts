import { deflateSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { createProject, defaultVenue, newSet, type Project } from './model';
import { buildPerformerSheet, measureLabels, performerTitle } from './sheets';
import {
  buildGroupMessage,
  decodeShare,
  encodeAllFocusShares,
  encodeFocusShare,
  encodeShare,
  shareUrl,
  ShareError,
} from './shareCodec';
import { FOCUS_FORMAT, packShare, Writer, type Header } from './shareBits';

const BASE = 'https://fsoftt.github.io/compas/app/';

/** Drill-like show: sections in blocks that move between sets, positions at any decimal (as with snap off). */
function show(nPerf: number, nSets: number, venue = defaultVenue('field')): Project {
  const p = createProject('Desfile del 20 de julio', venue);
  p.sections = [
    { id: 'tp', name: 'Trompetas', prefix: 'T', color: '#d1495b' },
    { id: 'pc', name: 'Percusión', prefix: 'P', color: '#2f7fc1' },
  ];
  p.performers = Array.from({ length: nPerf }, (_, i) => ({
    id: `uuid-${i}-aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee`,
    label: `${i % 2 ? 'P' : 'T'}${Math.floor(i / 2) + 1}`,
    section: i % 2 ? 'pc' : 'tp',
    instrument: i % 2 ? 'drum' : 'trumpet',
    color: i % 2 ? '#2f7fc1' : '#d1495b',
    ...(i % 3 === 0 ? { name: `Persona ${i}` } : {}),
  }));
  let seed = 7;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  p.sets = Array.from({ length: nSets }, (_, s) => {
    const set = newSet(`Set ${s + 1}`, 8 + ((s * 7) % 24), {});
    set.hold = s % 3;
    p.performers.forEach((pf, i) => {
      const cols = Math.ceil(Math.sqrt(nPerf));
      const x = 40 + (i % cols) * 3 + s * 5 + rnd() * 0.4;
      const y = 10 + Math.floor(i / cols) * 3 + (s % 2) * 8 + rnd() * 0.4;
      set.positions[pf.id] = { x: Math.round(x * 1000) / 1000, y: Math.round(y * 1000) / 1000 };
    });
    return set;
  });
  return p;
}

const rowsOf = (p: Project, id: string) =>
  buildPerformerSheet(p, id, measureLabels(p))!.rows.map((r) => {
    const { setId, ...rest } = r;
    void setId;
    return rest;
  });

describe('per-performer link', () => {
  it('gives exactly the director sheet rows (counts, holds, anchors, curves, tempo map)', () => {
    const p = show(60, 10);
    p.music!.segments = [
      { startMeasure: 1, bpm: 96, beatsPerMeasure: 4 },
      { startMeasure: 5, bpm: 132, beatsPerMeasure: 3 },
    ];
    p.sets[0].startMeasure = 3;
    p.sets[4].anchorMeasure = 12;
    p.settings.easing = 'ease';
    const idx = 6;
    const me = p.performers[idx];
    p.sets[3].positions[me.id] = {
      ...p.sets[3].positions[me.id],
      path: 'curve',
      ctrl: { x: 51.234, y: 12.777 },
    };
    const d = decodeShare(encodeFocusShare(p, idx));
    expect(d.focus).toBe('p0');
    const got = rowsOf(d.project, 'p0');
    const want = rowsOf(p, me.id);
    expect(got).toHaveLength(want.length);
    for (let i = 0; i < want.length; i++) expect(got[i], `row ${i}`).toEqual(want[i]);
    expect(d.project.performers[0]).toMatchObject({
      label: me.label,
      instrument: me.instrument,
      name: me.name,
    });
    expect(d.project.sets.map((s) => [s.counts, s.hold])).toEqual(
      p.sets.map((s, i) => [i ? s.counts : 16, s.hold]),
    );
    expect(d.simplified).toEqual({ shown: d.project.performers.length, total: 60 });
  });

  it('every performer of a large show round-trips its own rows', () => {
    const p = show(40, 10);
    for (let i = 0; i < p.performers.length; i += 5) {
      const d = decodeShare(encodeFocusShare(p, i));
      expect(rowsOf(d.project, 'p0')).toEqual(rowsOf(p, p.performers[i].id));
    }
  });

  it('reports sizes and keeps a 200 x 20 link under 800 characters', () => {
    const out: string[] = [];
    for (const [n, s] of [
      [40, 10],
      [200, 20],
    ] as const) {
      const p = show(n, s);
      const full = shareUrl(encodeShare(p), BASE).length;
      const sizes = [0, Math.floor(n / 2), n - 1].map((i) => {
        const data = encodeFocusShare(p, i);
        const d = decodeShare(data);
        return { url: shareUrl(data, BASE).length, shown: d.project.performers.length };
      });
      out.push(
        `${n}x${s}: full ${full} chars; per performer ${sizes.map((x) => `${x.url} (${x.shown} shown)`).join(', ')}`,
      );
      if (n === 200) for (const x of sizes) expect(x.url).toBeLessThanOrEqual(800);
    }
    console.log(out.join('\n'));
  });

  it('keeps the nearest neighbours and simplifies the others', () => {
    const p = show(200, 20);
    const idx = 100;
    const d = decodeShare(encodeFocusShare(p, idx));
    expect(d.project.performers.length).toBeGreaterThan(1);
    expect(d.project.performers.length).toBeLessThan(200);
    // the performer is first and every kept position is within a step of the director's
    const byLabel = new Map(p.performers.map((x) => [x.label + x.instrument, x]));
    for (const pf of d.project.performers.slice(1)) {
      const src = byLabel.get(pf.label + pf.instrument)!;
      expect(src).toBeDefined();
      const pos = d.project.sets[5].positions[pf.id];
      const real = p.sets[5].positions[src.id];
      expect(Math.hypot(pos.x - real.x, pos.y - real.y)).toBeLessThan(1);
    }
  });

  it('a small show keeps everybody, finer than a whole step', () => {
    const p = show(8, 4);
    const d = decodeShare(encodeFocusShare(p, 2));
    expect(d.project.performers).toHaveLength(8);
    const real = p.sets[2].positions[p.performers[5].id];
    const lab = p.performers[5].label + p.performers[5].instrument;
    const got = d.project.performers.find((x) => x.label + x.instrument === lab)!;
    const pos = d.project.sets[2].positions[got.id];
    expect(Math.hypot(pos.x - real.x, pos.y - real.y)).toBeLessThan(0.2);
  });

  it('names off: no names, the performer keeps their label', () => {
    const p = show(20, 4);
    const d = decodeShare(encodeFocusShare(p, 3, { names: false }));
    expect(d.anonymous).toBe(true);
    expect(d.project.performers.every((x) => !x.name)).toBe(true);
    expect(d.project.performers[0].label).toBe(p.performers[3].label);
    expect(d.project.name).toBe('Compas');
  });

  it('honours a smaller budget', () => {
    const p = show(200, 20);
    const small = encodeFocusShare(p, 4, { budget: 520 });
    expect(small.length).toBeLessThanOrEqual(520);
    expect(decodeShare(small).project.performers.length).toBeLessThan(
      decodeShare(encodeFocusShare(p, 4)).project.performers.length,
    );
  });

  it('old links (format 1) still decode', () => {
    const OLD =
      'Y3zMWK1UXKZkZaKjBCSjjXRMLHSMjWJ1lIqBvGgDHQMdpeDUEgVDpVidaEMzGNcIygXqAnGNlWKBOtJBOpRCivJzC1JLEouVdJRCgFg5xdDE0jQJrCINosJQCWQOUK6kqBSkFshyzEsEGakUYoQuBxY1xhAFmpanZKUUlpmalQ8UzwGyU0FW5ipZVUNcYqhjaGSgYxIbW1u7gPECYwNTAyMIamhoiIiIQEgA';
    const d = decodeShare(OLD);
    expect(d.focus).toBeUndefined();
    expect(d.simplified).toBeUndefined();
    expect(d.project.name).toBe('Viejo');
    expect(d.project.performers.map((x) => performerTitle(x))).toEqual(['T1 · Ana', 'T2', 'T3']);
    expect(d.project.sets).toHaveLength(3);
    expect(d.project.sets[2].hold).toBe(4);
    expect(d.project.sets[1].positions['p2']).toEqual({ x: 18.5, y: 9.25 });
    expect(d.lang).toBe('es');
  });

  it('builds links for everybody without blocking, then the group message', async () => {
    const p = show(30, 6);
    let last = 0;
    const all = await encodeAllFocusShares(p, {}, (d) => (last = d));
    expect(all).toHaveLength(30);
    expect(last).toBe(30);
    const items = p.performers.map((pf, i) => ({
      title: performerTitle(pf),
      url: shareUrl(all[i], BASE, undefined),
    }));
    const msg = buildGroupMessage(items.slice(0, 2));
    const lines = msg.split('\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe(`T1 · Persona 0: ${items[0].url}`);
    expect(lines[1].startsWith('P1: ')).toBe(true);
    const stop = await encodeAllFocusShares(p, {}, undefined, () => true);
    expect(stop).toHaveLength(0);
  });

  it('refuses an unknown performer', () => {
    expect(() => encodeFocusShare(show(3, 2), 9)).toThrow(ShareError);
  });
});

describe('per-performer link: hostile payloads', () => {
  const header = (over: Partial<Header> = {}, nP = 2, nS = 2): Header => ({
    sv: 4,
    v: [0],
    s: Array.from({ length: nS }, (): [number, number] => [8, 0]),
    g: [['A', 'A', '#aa0000']],
    f: Array.from({ length: nP }, (_, i): [string, number] => [`A${i}`, 0]),
    ...over,
  });
  const body = (n: number, v = 1) => {
    const w = new Writer();
    for (let i = 0; i < n; i++) w.svar(v);
    return Uint8Array.from(w.bytes);
  };
  const pack = (h: Header, b: Uint8Array) => packShare(FOCUS_FORMAT, h, b, (x) => deflateSync(x));
  const code = (fn: () => unknown) => {
    try {
      fn();
    } catch (e) {
      return e instanceof Error ? ((e as ShareError).code ?? e.constructor.name) : 'other';
    }
    return 'ok';
  };

  it('accepts a minimal valid one', () => {
    expect(code(() => decodeShare(pack(header(), body(8))))).toBe('ok');
  });
  it('truncated body, no performers, too many cells', () => {
    expect(code(() => decodeShare(pack(header(), body(3))))).toBe('corrupt');
    expect(code(() => decodeShare(pack(header({ f: [] }), body(8))))).toBe('tooBig');
    expect(code(() => decodeShare(pack(header({}, 1000, 300), body(8))))).toBe('tooBig');
  });
  it('coordinates out of range, hostile quantizer and counts', () => {
    expect(code(() => decodeShare(pack(header(), body(8, 5_000_000_000))))).toBe('schema');
    expect(code(() => decodeShare(pack(header({ fq: 0 }), body(8))))).toBe('ok');
    expect(code(() => decodeShare(pack(header({ fq: 1e9 }), body(8, 5_000_000))))).toBe('schema');
    const d = decodeShare(pack(header({ fc: 1e12 }), body(8)));
    expect(d.simplified!.total).toBeLessThanOrEqual(100_000);
    expect(decodeShare(pack(header({ fc: -5 as unknown as number }), body(8))).simplified!.total).toBe(2);
  });
  it('prototype keys and bad curve points do not leak', () => {
    const h = JSON.parse(
      '{"sv":4,"v":[0],"s":[[8,0],[8,0]],"g":[["A","A","#aa0000"]],"f":[["A0",0],["A1",0]],"__proto__":{"polluted":1},"k":[[1,0,"x",null],[9,9,1,1],[1,0,1e30,1]]}',
    ) as Header;
    const d = decodeShare(pack(h, body(8)));
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(d.project.sets[1].positions.p0.path).toBeUndefined();
  });
  it('a newer format is reported as newer, a bomb as too big', () => {
    const w = new Uint8Array(10);
    w[0] = 9;
    expect(code(() => decodeShare(Buffer.from(deflateSync(w)).toString('base64url')))).toBe('newer');
    const bomb = deflateSync(new Uint8Array(3 * 1024 * 1024).fill(2), { level: 9 });
    expect(code(() => decodeShare(Buffer.from(bomb).toString('base64url')))).toBe('tooBig');
  });
});
