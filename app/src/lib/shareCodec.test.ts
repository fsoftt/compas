import { deflateSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { positionAt, buildTimeline } from './animation';
import { buildPerformerSheet, measureLabels } from './sheets';
import { compileTempo, planAnchors } from './tempo';
import { createProject, defaultVenue, newSet, SCHEMA_VERSION, type Project } from './model';
import {
  QUANT,
  QR_MAX_URL_LENGTH,
  SAFE_URL_LENGTH,
  ShareError,
  decodeShare,
  encodeShare,
  fromBase64Url,
  parseShareHash,
  shareUrl,
  showKey,
  toBase64Url,
} from './shareCodec';

/** A drill-like show: sections in blocks that shift and rotate between sets, with small jitter. */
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
  }));
  let seed = 7;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  p.sets = Array.from({ length: nSets }, (_, s) => {
    const set = newSet(`Set ${s + 1}`, 16, {});
    p.performers.forEach((pf, i) => {
      const cols = Math.ceil(Math.sqrt(nPerf));
      const x = 40 + (i % cols) * 3 + s * 5 + rnd() * 0.4;
      const y = 10 + Math.floor(i / cols) * 3 + (s % 2) * 8 + rnd() * 0.4;
      set.positions[pf.id] = { x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100 };
    });
    return set;
  });
  return p;
}

describe('share codec: 3D facing', () => {
  it('carries explicit facings and the automatic switch through a link', () => {
    const p = show(6, 4);
    p.sets[1].positions[p.performers[2].id].facing = 'front';
    p.sets[2].positions[p.performers[0].id].facing = 'back';
    p.sets[3].positions[p.performers[5].id].facing = 'move';
    p.settings.autoFacing = false;
    const q = decodeShare(encodeShare(p)).project;
    expect(q.sets[1].positions[q.performers[2].id].facing).toBe('front');
    expect(q.sets[2].positions[q.performers[0].id].facing).toBe('back');
    expect(q.sets[3].positions[q.performers[5].id].facing).toBe('move');
    expect(q.sets[1].positions[q.performers[3].id].facing).toBeUndefined();
    expect(q.settings.autoFacing).toBe(false);
    expect(q.schemaVersion).toBe(SCHEMA_VERSION);
  });
  it('links without facing (older ones, or none chosen) decode with automatic facing on', () => {
    const p = show(4, 3);
    const q = decodeShare(encodeShare(p)).project;
    expect(q.settings.autoFacing).toBe(true);
    expect(q.sets.every((s) => Object.values(s.positions).every((x) => x.facing === undefined))).toBe(true);
  });
  it('keeps a facing only on later sets', () => {
    const p = show(3, 2);
    p.sets[1].positions[p.performers[0].id].facing = 'front';
    const hash = encodeShare(p);
    expect(decodeShare(hash).project.sets[1].positions.p0.facing).toBe('front');
    // never on the first set
    p.sets[0].positions[p.performers[1].id].facing = 'back';
    expect(decodeShare(encodeShare(p)).project.sets[0].positions.p1.facing).toBeUndefined();
  });
});

describe('share codec', () => {
  it('keeps the timing of anchored sets and tempo changes identical to the editor (60 performers)', () => {
    const p = show(60, 8);
    p.music!.segments = [
      { startMeasure: 1, bpm: 96, beatsPerMeasure: 4 },
      { startMeasure: 5, bpm: 132, beatsPerMeasure: 3 },
      { startMeasure: 12, bpm: 80, beatsPerMeasure: 4 },
    ];
    p.sets[0].startMeasure = 3;
    p.sets[2].anchorMeasure = 12;
    p.sets[5].anchorMeasure = 28;
    p.sets[3].hold = 5;
    // what the editor stores after reconcileAnchors
    const plan = planAnchors(p.sets, compileTempo(p.music!, 3));
    expect(plan.broken.some(Boolean)).toBe(false);
    plan.counts.forEach((c, i) => i > 0 && (p.sets[i].counts = c));
    const q = decodeShare(encodeShare(p)).project;
    expect(q.sets.map((s) => s.counts)).toEqual(p.sets.map((s) => (s === p.sets[0] ? 16 : s.counts)));
    expect(q.sets[2].anchorMeasure).toBe(12);
    expect(q.sets[5].anchorMeasure).toBe(28);
    expect(q.sets[1].anchorMeasure).toBeUndefined();
    expect(measureLabels(q)).toEqual(measureLabels(p));
    const tp = buildTimeline(p.sets);
    const tq = buildTimeline(q.sets);
    expect(tq.total).toBe(tp.total);
    for (let t = 0; t <= tp.total; t += 7.3) {
      const a = positionAt(p, t);
      const b = positionAt(q, t);
      p.performers.forEach((pf, i) => {
        expect(Math.abs(a[pf.id].x - b[q.performers[i].id].x)).toBeLessThan(0.14);
        expect(Math.abs(a[pf.id].y - b[q.performers[i].id].y)).toBeLessThan(0.14);
      });
    }
    const sa = buildPerformerSheet(p, p.performers[17].id)!;
    const sb = buildPerformerSheet(q, q.performers[17].id)!;
    expect(sb.rows.map((r) => [r.measure, r.counts, r.hold, r.name])).toEqual(
      sa.rows.map((r) => [r.measure, r.counts, r.hold, r.name]),
    );
  });

  it('still decodes links made before anchors were shared', () => {
    const p = show(4, 3);
    const got = decodeShare(encodeShare(p));
    expect(got.project.sets.every((s) => s.anchorMeasure === undefined)).toBe(true);
  });

  it('round trips within the quantization step', () => {
    const p = show(40, 10);
    p.sets[3].positions[p.performers[5].id] = { x: 30.3, y: 12.7, path: 'curve', ctrl: { x: 35.1, y: 20.9 } };
    p.sets[3].counts = 24;
    p.sets[3].hold = 4;
    p.settings.easing = 'ease';
    p.music!.segments = [
      { startMeasure: 1, bpm: 96, beatsPerMeasure: 4 },
      { startMeasure: 9, bpm: 120, beatsPerMeasure: 3, beatUnit: 8 },
    ];
    p.music!.offset = 1.25;
    p.music!.audio = { name: 'marcha.mp3', size: 1, duration: 183.4, type: 'audio/mpeg' };
    const got = decodeShare(encodeShare(p));
    const q = got.project;
    expect(q.name).toBe(p.name);
    expect(q.venue).toEqual(p.venue);
    expect(q.performers.map((x) => x.label)).toEqual(p.performers.map((x) => x.label));
    expect(q.performers[1].color).toBe('#2f7fc1');
    expect(q.performers[1].instrument).toBe('drum');
    expect(q.sections.map((s) => s.name)).toEqual(['Trompetas', 'Percusión']);
    expect(q.sets.length).toBe(10);
    expect(q.sets[3].counts).toBe(24);
    expect(q.sets[3].hold).toBe(4);
    expect(q.settings.easing).toBe('ease');
    p.sets.forEach((s, si) =>
      p.performers.forEach((pf, pi) => {
        const a = s.positions[pf.id];
        const b = q.sets[si].positions[q.performers[pi].id];
        expect(Math.abs(a.x - b.x)).toBeLessThanOrEqual(0.5 / QUANT + 1e-9);
        expect(Math.abs(a.y - b.y)).toBeLessThanOrEqual(0.5 / QUANT + 1e-9);
      }),
    );
    const cp = q.sets[3].positions[q.performers[5].id];
    expect(cp.path).toBe('curve');
    expect(cp.ctrl!.x).toBeCloseTo(35.1, 1);
    expect(q.music!.segments[1]).toMatchObject({
      startMeasure: 9,
      bpm: 120,
      beatsPerMeasure: 3,
      beatUnit: 8,
    });
    expect(q.music!.offset).toBe(1.25);
    expect(got.audioHint).toEqual({ name: 'marcha.mp3', duration: 183.4 });
    expect(q.music!.audioId).toBeUndefined();
  });

  it('works for every venue type', () => {
    for (const v of ['street', 'field', 'stage'] as const) {
      const got = decodeShare(encodeShare(show(6, 3, defaultVenue(v)))).project;
      expect(got.venue.type).toBe(v);
    }
  });

  it('can leave names out', () => {
    const p = show(8, 3);
    const got = decodeShare(encodeShare(p, { names: false }));
    expect(got.anonymous).toBe(true);
    expect(got.project.name).toBe('Compas');
    expect(JSON.stringify(got.project)).not.toContain('Desfile');
    expect(got.project.performers[0].label).toMatch(/^[A-Z#]+1$/);
    expect(got.project.sets[1].name).toBe('Set 2');
  });

  it('carries the director language, and old links without it still decode', () => {
    const p = show(6, 2);
    expect(decodeShare(encodeShare(p, { lang: 'en' })).lang).toBe('en');
    expect(decodeShare(encodeShare(p, { lang: 'es', names: false })).lang).toBe('es');
    expect(decodeShare(encodeShare(p)).lang).toBeUndefined();
  });

  it('warns about long links from 4000 characters', () => {
    expect(SAFE_URL_LENGTH).toBe(4000);
  });

  it('keeps URLs short: size report', () => {
    const base = 'https://fsoftt.github.io/compas/app/';
    const a = shareUrl(encodeShare(show(40, 10)), base).length;
    const b = shareUrl(encodeShare(show(200, 20)), base).length;
    console.log(`share url length: 40x10 = ${a}, 200x20 = ${b}`);
    expect(a).toBeLessThan(SAFE_URL_LENGTH);
    expect(b).toBeLessThan(SAFE_URL_LENGTH * 2);
    expect(a).toBeGreaterThan(QR_MAX_URL_LENGTH - 1800);
    // a tiny show fits a QR
    expect(shareUrl(encodeShare(show(8, 3)), base).length).toBeLessThan(QR_MAX_URL_LENGTH);
    // delta + deflate beats the plain JSON by a wide margin
    expect(a).toBeLessThan(JSON.stringify(show(40, 10)).length / 8);
  });

  it('is stable: same show, same link', () => {
    const p = show(10, 4);
    expect(encodeShare(p)).toBe(encodeShare(p));
  });
});

describe('hostile payloads', () => {
  const ok = encodeShare(show(4, 2));
  const refused = (s: string) => {
    try {
      decodeShare(s);
    } catch (e) {
      expect(e instanceof ShareError || (e as Error).name === 'Error' || e instanceof Error).toBe(true);
      return true;
    }
    return false;
  };

  it('refuses bad base64', () => {
    for (const bad of ['!!!', 'a b', 'abc$', '<script>', ok + '=', 'A', '../etc']) {
      expect(() => decodeShare(bad)).toThrow(ShareError);
    }
  });
  it('refuses garbage that is valid base64', () => {
    expect(refused(toBase64Url(new Uint8Array([1, 2, 3, 4, 5, 6])))).toBe(true);
    expect(refused(toBase64Url(deflateSync(new Uint8Array([9, 9, 9]))))).toBe(true);
    expect(refused('')).toBe(true);
  });
  it('caps a deflate bomb without allocating it', () => {
    const bomb = toBase64Url(deflateSync(new Uint8Array(150 * 1024 * 1024), { level: 9 }));
    expect(bomb.length).toBeLessThan(400_000);
    const t0 = performance.now();
    expect(() => decodeShare(bomb)).toThrow('tooBig');
    expect(performance.now() - t0).toBeLessThan(2000);
  });
  it('refuses oversize data strings', () => {
    expect(() => decodeShare('A'.repeat(500_000))).toThrow(ShareError);
  });
  const packed = (header: unknown, body: number[] = []) => {
    const head = new TextEncoder().encode(typeof header === 'string' ? header : JSON.stringify(header));
    const len: number[] = [];
    let n = head.length;
    while (n >= 128) {
      len.push((n % 128) | 128);
      n = Math.floor(n / 128);
    }
    len.push(n);
    return toBase64Url(deflateSync(Uint8Array.from([1, ...len, ...head, ...body])));
  };
  const hdr = (extra: object = {}) => ({
    sv: 4,
    v: [0],
    s: [[0, 0]],
    g: [],
    f: [['A', -1]],
    ...extra,
  });
  it('accepts a minimal valid header (sanity of the helper)', () => {
    expect(decodeShare(packed(hdr(), [0, 0])).project.performers.length).toBe(1);
  });
  it('refuses counts that do not match the body', () => {
    expect(() => decodeShare(packed(hdr(), [0]))).toThrow(ShareError);
    expect(() =>
      decodeShare(packed(hdr({ f: Array(900).fill(['x', -1]), s: Array(300).fill([1, 0]) }), [0])),
    ).toThrow(ShareError);
  });
  it('refuses huge coordinates and huge varints', () => {
    // 2^35 as varint
    expect(() => decodeShare(packed(hdr(), [0x80, 0x80, 0x80, 0x80, 0x80, 0x01, 0]))).toThrow(ShareError);
    // 7 continuation bytes
    expect(() => decodeShare(packed(hdr(), [0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x01, 0]))).toThrow(
      ShareError,
    );
  });
  it('refuses a venue with absurd size', () => {
    expect(() => decodeShare(packed(hdr({ v: [1, 1e9, 1e9] }), [0, 0]))).toThrow();
    expect(() => decodeShare(packed(hdr({ v: [9] }), [0, 0]))).toThrow(ShareError);
  });
  it('ignores __proto__ / constructor keys and cannot pollute', () => {
    const evil =
      '{"sv":4,"v":[0],"s":[[0,0]],"g":[],"f":[["A",-1]],"__proto__":{"polluted":1},"constructor":{"prototype":{"p2":1}}}';
    const got = decodeShare(packed(evil, [0, 0]));
    expect(got.project.performers.length).toBe(1);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(({} as Record<string, unknown>).p2).toBeUndefined();
  });
  it('sanitizes colors, labels and numbers', () => {
    const got = decodeShare(
      packed(
        hdr({
          n: '<img src=x onerror=alert(1)>',
          g: [['<b>x</b>', 'TOOLONGPREFIX', 'url(javascript:alert(1))']],
          f: [['A'.repeat(500), 0, 'red; background:url(x)', 'i'.repeat(300)]],
          s: [
            [0, 0],
            [99999, -5, 'n'.repeat(1000)],
          ],
          m: { g: [[1, 1e9, -3]], o: 1e12, u: 7 },
        }),
        [0, 0, 0, 0],
      ),
    );
    const p = got.project;
    expect(p.performers[0].label.length).toBeLessThanOrEqual(60);
    expect(p.performers[0].color).toMatch(/^#[0-9a-f]{6}$/i);
    expect(p.sections[0].color).toMatch(/^#[0-9a-f]{6}$/i);
    expect(p.sections[0].prefix.length).toBeLessThanOrEqual(3);
    expect(p.sets[1].counts).toBeLessThanOrEqual(999);
    expect(p.sets[1].hold).toBe(0);
    expect(p.sets[1].name.length).toBeLessThanOrEqual(100);
    expect(p.music!.offset).toBeLessThanOrEqual(1e5);
    expect(p.music!.countUnit).toBe(1);
    expect(p.music!.segments.every((s) => s.bpm <= 300 && s.beatsPerMeasure >= 1)).toBe(true);
  });
  it('refuses a newer format', () => {
    expect(() => decodeShare(toBase64Url(deflateSync(Uint8Array.from([2, 0]))))).toThrow(ShareError);
  });
});

describe('links', () => {
  it('parses the viewer hash with and without a performer', () => {
    expect(parseShareHash('#/v/abc_-123')).toEqual({ data: 'abc_-123', performer: undefined });
    expect(parseShareHash('#/v/abc?p=p12')).toEqual({ data: 'abc', performer: 'p12' });
    expect(parseShareHash('/v/abc?p=p3')?.performer).toBe('p3');
  });
  it('ignores bad performer values and other routes', () => {
    expect(parseShareHash('#/v/abc?p=__proto__')?.performer).toBeUndefined();
    expect(parseShareHash('#/v/abc?p=<x>')?.performer).toBeUndefined();
    expect(parseShareHash('#/p/abc')).toBeUndefined();
    expect(parseShareHash('')).toBeUndefined();
  });
  it('builds links that parse back', () => {
    const data = encodeShare(show(5, 2));
    const url = shareUrl(data, 'https://x.test/compas/app/#/old', 'p3');
    expect(url.startsWith('https://x.test/compas/app/#/v/')).toBe(true);
    const hash = url.slice(url.indexOf('#'));
    expect(parseShareHash(hash)).toEqual({ data, performer: 'p3' });
    expect(decodeShare(data).project.performers[3].id).toBe('p3');
  });
  it('base64url round trip and key stability', () => {
    const b = Uint8Array.from({ length: 300 }, (_, i) => (i * 37) & 255);
    expect([...fromBase64Url(toBase64Url(b))]).toEqual([...b]);
    expect(showKey('abc')).toBe(showKey('abc'));
    expect(showKey('abc')).not.toBe(showKey('abd'));
  });
});
