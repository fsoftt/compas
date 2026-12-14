import { describe, expect, it } from 'vitest';
import { PDFDocument, PDFRawStream, decodePDFRawStream } from 'pdf-lib';
import { buildOverviewPdf, buildSheetsPdf, Cancelled } from './exportPdf';
import { createProject, defaultVenue, newSet, type Project } from './model';

function make(type: 'field' | 'stage' | 'street', performers = 3, sets = 3): Project {
  const p = createProject('Desfile Ñandú', defaultVenue(type));
  p.sections = [{ id: 'trumpet', name: 'Trompetas', prefix: 'T', color: '#ff5a5f' }];
  p.performers = Array.from({ length: performers }, (_, i) => ({
    id: `p${i}`,
    label: `T${i + 1}`,
    instrument: 'trumpet',
    section: 'trumpet',
    color: '#ff5a5f',
  }));
  p.sets = Array.from({ length: sets }, (_, i) => (i === 0 ? p.sets[0] : newSet(`Set ${i + 1}`, 8)));
  p.sets.forEach((s, i) =>
    p.performers.forEach((pf, k) => (s.positions[pf.id] = { x: 20 + i * 9 + k * 3, y: 10 + k * 2 })),
  );
  return p;
}
const hexOf = (s: string) =>
  [...s].map((c) => c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')).join('');
/** Text of every content stream of the PDF (decoded), as latin1. */
async function text(bytes: Uint8Array): Promise<string> {
  const doc = await PDFDocument.load(bytes);
  let out = '';
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFRawStream) out += Buffer.from(decodePDFRawStream(obj).decode()).toString('latin1');
  }
  return out;
}
const opts = { pageSize: 'letter' as const, lang: 'es' as const };

describe('PDF generation', () => {
  it.each(['field', 'stage', 'street'] as const)(
    'sheets for all performers (%s): bytes, pages, label text',
    async (type) => {
      const p = make(type);
      const progress: number[] = [];
      const bytes = await buildSheetsPdf(p, { kind: 'all' }, opts, (d) => progress.push(d));
      expect(bytes.length).toBeGreaterThan(1000);
      expect(Buffer.from(bytes).toString('latin1').startsWith('%PDF')).toBe(true);
      const doc = await PDFDocument.load(bytes);
      expect(doc.getPageCount()).toBe(3);
      expect(await text(bytes)).toContain(hexOf('T2'));
      expect(progress).toEqual([1, 2, 3]);
    },
  );
  it('one performer, one section, A4 size, English', async () => {
    const p = make('field');
    const one = await PDFDocument.load(
      await buildSheetsPdf(p, { kind: 'one', id: 'p1' }, { pageSize: 'a4', lang: 'en' }),
    );
    expect(one.getPageCount()).toBe(1);
    expect(Math.round(one.getPage(0).getSize().width)).toBe(595);
    const sec = await PDFDocument.load(await buildSheetsPdf(p, { kind: 'section', id: 'trumpet' }, opts));
    expect(sec.getPageCount()).toBe(3);
  });
  it('many sets flow onto more pages for the same performer', async () => {
    const p = make('stage', 1, 30);
    const doc = await PDFDocument.load(await buildSheetsPdf(p, { kind: 'all' }, opts));
    expect(doc.getPageCount()).toBeGreaterThan(2);
  });
  it('accents, ñ and unsupported characters do not break it', async () => {
    const p = make('stage', 1, 2);
    p.performers[0].label = 'Ñú😀';
    p.sets[1].name = 'Señal ¿qué? ¡sí!';
    const bytes = await buildSheetsPdf(p, { kind: 'all' }, opts);
    expect(await text(bytes)).toContain(hexOf('Señal'.replace('ñ', 'ñ')));
  });
  it('drops emoji instead of printing question marks; an emoji-only name still shows something', async () => {
    const p = make('stage', 2, 2);
    p.performers[0].label = 'Ñú😀';
    p.performers[1].label = '🎺';
    p.sets[1].name = 'Entrada 🎉 final';
    const out = await text(await buildSheetsPdf(p, { kind: 'all' }, opts));
    expect(out).toContain(hexOf('Ñú'));
    expect(out).not.toContain(hexOf('Ñú?'));
    expect(out).toContain(hexOf('Entrada final'));
    expect(out).toContain(hexOf('?'));
  });
  it('overview: one landscape page per set', async () => {
    const p = make('field', 4, 5);
    const bytes = await buildOverviewPdf(p, { ...opts, paths: true });
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(5);
    const { width, height } = doc.getPage(0).getSize();
    expect(width).toBeGreaterThan(height);
    expect(await text(bytes)).toContain(hexOf('T3'));
    const noPaths = await buildOverviewPdf(p, opts);
    expect(noPaths.length).toBeLessThan(bytes.length);
  });
  it('can be cancelled', async () => {
    const p = make('field');
    await expect(buildSheetsPdf(p, { kind: 'all' }, opts, undefined, () => true)).rejects.toBeInstanceOf(
      Cancelled,
    );
  });
  it('an empty project still gives a valid page', async () => {
    const p = createProject('Vacío', defaultVenue('field'));
    expect((await PDFDocument.load(await buildSheetsPdf(p, { kind: 'all' }, opts))).getPageCount()).toBe(1);
  });
});
