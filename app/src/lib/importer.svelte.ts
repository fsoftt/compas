import { ImportError } from './compasFile';
import { JobCancelled, JobError } from './jobClient';
import { commitImport, parseImport } from './projectIO';
import type { Unpacked } from './compasFile';
import type { Project } from './model';
import { addReceivedShow } from './shows';

/** Import flow shared by the picker, drag and drop and the PWA file handler. One at a time. */
class Importer {
  busy = $state(false);
  /** Error code (`import.err.<code>`) of the last failure. */
  error = $state('');
  /** A project with the same id is stored: ask replace or copy. */
  conflict = $state.raw<{ unpacked: Unpacked; existing: Project } | null>(null);
  /** The last project that was stored. */
  last = $state.raw<Project | null>(null);
  /** Bumped after a project is stored so lists can refresh. */
  version = $state(0);
  /** A file arrived by drag and drop or from the OS: ask whether to watch it as a student or import it to edit. */
  choose = $state.raw<{ unpacked: Unpacked; existing: Project | undefined } | null>(null);
  open = $derived(this.busy || !!this.error || !!this.conflict || !!this.choose);
  /** Opens the viewer of a received show (set by the shell). */
  onView: ((id: string) => void) | undefined;
  /** Test hook: opens the editor of the imported project (set by the shell). */
  onImported: ((p: Project) => void) | undefined;

  private fail(e: unknown) {
    this.error =
      e instanceof ImportError || e instanceof JobError ? e.code : e instanceof JobCancelled ? '' : 'notZip';
    if (!/^(notZip|noProject|badJson|schema|newer|tooBig|tooMany)$/.test(this.error)) this.error = 'notZip';
  }

  /** Import to edit (the Import button): store it, asking replace or copy when it exists. */
  async handle(file: Blob) {
    if (this.busy) return;
    this.reset();
    this.busy = true;
    try {
      const { unpacked, existing } = await parseImport(file);
      if (existing) this.conflict = { unpacked, existing };
      else await this.finish(unpacked, 'replace');
    } catch (e) {
      this.fail(e);
    } finally {
      this.busy = false;
    }
  }

  /** Student mode: keep the file as a received show and open the viewer (share sheet, "open file" button). */
  async view(file: Blob) {
    if (this.busy) return;
    this.reset();
    this.busy = true;
    try {
      const { unpacked } = await parseImport(file);
      await this.keep(unpacked);
    } catch (e) {
      this.fail(e);
    } finally {
      this.busy = false;
    }
  }

  /** Drag and drop / OS file handler: read it, then ask what to do with it. */
  async ask(file: Blob) {
    if (this.busy) return;
    this.reset();
    this.busy = true;
    try {
      this.choose = await parseImport(file).then(({ unpacked, existing }) => ({ unpacked, existing }));
    } catch (e) {
      this.fail(e);
    } finally {
      this.busy = false;
    }
  }
  async chooseView() {
    const c = this.choose;
    if (!c || this.busy) return;
    this.busy = true;
    try {
      await this.keep(c.unpacked);
    } catch {
      this.error = 'schema';
    } finally {
      this.choose = null;
      this.busy = false;
    }
  }
  async chooseImport() {
    const c = this.choose;
    if (!c || this.busy) return;
    this.choose = null;
    if (c.existing) this.conflict = { unpacked: c.unpacked, existing: c.existing };
    else {
      this.busy = true;
      try {
        await this.finish(c.unpacked, 'replace');
      } catch {
        this.error = 'schema';
      } finally {
        this.busy = false;
      }
    }
  }
  private async keep(u: Unpacked) {
    const rec = await addReceivedShow(u);
    this.version++;
    this.onView?.(rec.id);
  }
  private reset() {
    this.error = '';
    this.conflict = null;
    this.choose = null;
  }
  private async finish(u: Unpacked, mode: 'replace' | 'copy', suffix?: string) {
    const p = await commitImport(u, mode, suffix);
    this.last = p;
    this.conflict = null;
    this.version++;
    this.onImported?.(p);
  }
  async resolve(mode: 'replace' | 'copy', suffix: string) {
    const c = this.conflict;
    if (!c) return;
    this.busy = true;
    try {
      await this.finish(c.unpacked, mode, suffix);
    } catch {
      this.error = 'schema';
    } finally {
      this.busy = false;
    }
  }
  dismiss() {
    this.reset();
  }
}

export const importer = new Importer();
