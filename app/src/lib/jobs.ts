import { buildOverviewPdf, buildSheetsPdf, type PdfOptions } from './exportPdf';
import type { StoredTemplate } from './storage';
import { packCompas, unpackCompas, type AudioPayload, type Unpacked } from './compasFile';
import type { Project } from './model';
import type { SheetScope } from './sheets';

/** Heavy work that runs inside a Web Worker (see files.worker.ts): PDFs and zips. */
export type JobRequest =
  | { kind: 'sheets'; project: Project; scope: SheetScope; opts: PdfOptions }
  | { kind: 'overview'; project: Project; opts: PdfOptions }
  | { kind: 'pack'; project: Project; audio?: AudioPayload; templates?: StoredTemplate[] }
  | { kind: 'unpack'; bytes: Uint8Array };

export type JobResult = { bytes: Uint8Array } | { unpacked: Unpacked };

/** Pure job runner: used by the worker and directly by tests. */
export async function runJob(
  req: JobRequest,
  onProgress?: (done: number, total: number) => void,
  cancel?: () => boolean,
): Promise<JobResult> {
  switch (req.kind) {
    case 'sheets':
      return { bytes: await buildSheetsPdf(req.project, req.scope, req.opts, onProgress, cancel) };
    case 'overview':
      return { bytes: await buildOverviewPdf(req.project, req.opts, onProgress, cancel) };
    case 'pack':
      return { bytes: packCompas(req.project, req.audio, req.templates) };
    case 'unpack':
      return { unpacked: unpackCompas(req.bytes) };
  }
}
