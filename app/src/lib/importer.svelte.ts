import { ImportError } from './compasFile';
import { JobCancelled, JobError } from './jobClient';
import { commitImport, parseImport } from './projectIO';
import type { Unpacked } from './compasFile';
import type { Project } from './model';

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
  open = $derived(this.busy || !!this.error || !!this.conflict);
  /** Test hook: opens the editor of the imported project (set by the shell). */
  onImported: ((p: Project) => void) | undefined;

  async handle(file: Blob) {
    if (this.busy) return;
    this.error = '';
    this.conflict = null;
    this.busy = true;
    try {
      const { unpacked, existing } = await parseImport(file);
      if (existing) this.conflict = { unpacked, existing };
      else await this.finish(unpacked, 'replace');
    } catch (e) {
      this.error =
        e instanceof ImportError || e instanceof JobError
          ? e.code
          : e instanceof JobCancelled
            ? ''
            : 'notZip';
      if (!/^(notZip|noProject|badJson|schema|newer|tooBig|tooMany)$/.test(this.error)) this.error = 'notZip';
    } finally {
      this.busy = false;
    }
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
    this.error = '';
    this.conflict = null;
  }
}

export const importer = new Importer();
