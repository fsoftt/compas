<script lang="ts">
  import type { Project } from '../lib/model';
  import { settings, t } from '../lib/settings.svelte';
  import { focusTrap } from '../lib/focusTrap';
  import { exportName, projectJson } from '../lib/compasFile';
  import { startJob, JobCancelled, type Job } from '../lib/jobClient';
  import type { JobRequest } from '../lib/jobs';
  import { downloadBlob, exportCompas, shareOrDownload, toBlob } from '../lib/projectIO';
  import { performerTitle, type SheetScope } from '../lib/sheets';

  let {
    project,
    performerId,
    initialTab = 'sheets',
    onclose,
  }: {
    project: Project;
    performerId?: string;
    initialTab?: 'sheets' | 'overview' | 'file';
    onclose: () => void;
  } = $props();

  // svelte-ignore state_referenced_locally
  let tab = $state<'sheets' | 'overview' | 'file'>(initialTab);
  // svelte-ignore state_referenced_locally
  let scopeKind = $state<'one' | 'section' | 'all'>(performerId ? 'one' : 'all');
  // svelte-ignore state_referenced_locally
  let pid = $state(performerId ?? project.performers[0]?.id ?? '');
  // svelte-ignore state_referenced_locally
  let sid = $state(project.sections[0]?.id ?? '');
  let paths = $state(true);
  let withTemplates = $state(true);
  let withBand = $state(true);
  let forStudents = $state(false);
  // svelte-ignore state_referenced_locally
  let withAudio = $state(!!project.music?.audioId);
  let progress = $state<{ done: number; total: number } | null>(null);
  let error = $state('');
  let result = $state('');
  let job: Job<{ bytes: Uint8Array }> | undefined;
  const canShare = typeof navigator !== 'undefined' && typeof navigator.canShare === 'function';
  const busy = $derived(progress !== null);
  const hasAudio = $derived(!!project.music?.audioId);

  const scope = $derived<SheetScope>(
    scopeKind === 'one'
      ? { kind: 'one', id: pid }
      : scopeKind === 'section'
        ? { kind: 'section', id: sid }
        : { kind: 'all' },
  );
  const canGo = $derived(tab !== 'sheets' || scopeKind === 'all' || (scopeKind === 'one' ? !!pid : !!sid));
  const pdfOpts = $derived({ pageSize: settings.pageSize, lang: settings.lang });

  async function run(share: boolean) {
    error = result = '';
    progress = { done: 0, total: 1 };
    try {
      let blob: Blob;
      let name: string;
      if (tab === 'file') {
        const ex = await exportCompas(
          $state.snapshot(project) as Project,
          withAudio,
          (done, total) => (progress = { done, total }),
          withTemplates && !forStudents,
          withBand && !forStudents,
          forStudents,
        );
        job = ex.job;
        blob = toBlob((await job.promise).bytes, 'application/x-compas+zip');
        name = exportName(project);
      } else {
        const req: JobRequest =
          tab === 'sheets'
            ? {
                kind: 'sheets',
                project: $state.snapshot(project) as Project,
                scope: $state.snapshot(scope),
                opts: pdfOpts,
              }
            : { kind: 'overview', project: $state.snapshot(project) as Project, opts: { ...pdfOpts, paths } };
        job = startJob<{ bytes: Uint8Array }>(req, (done, total) => (progress = { done, total }));
        blob = toBlob((await job.promise).bytes, 'application/pdf');
        name = exportName(project, tab === 'sheets' ? '-hojas.pdf' : '-general.pdf');
      }
      if (share) await shareOrDownload(blob, name, project.name);
      else downloadBlob(blob, name);
      result = name;
    } catch (e) {
      if (!(e instanceof JobCancelled)) error = t('export.error');
    } finally {
      progress = null;
      job = undefined;
    }
  }
  function cancel() {
    job?.cancel();
  }
  function json() {
    downloadBlob(
      new Blob([projectJson(project)], { type: 'application/json' }),
      exportName(project, '.json'),
    );
  }
  function onKey(e: KeyboardEvent) {
    if (e.key === 'Escape' && !busy) onclose();
  }
</script>

<svelte:window onkeydown={onKey} />

<div
  class="backdrop"
  role="dialog"
  aria-modal="true"
  aria-label={t('export.title')}
  tabindex="-1"
  use:focusTrap
>
  <div class="dialog card" data-testid="export-dialog">
    <h2>{t('export.title')}</h2>
    <div class="seg three" role="tablist">
      {#each ['sheets', 'overview', 'file'] as const as k (k)}
        <button
          role="tab"
          aria-selected={tab === k}
          class:sel={tab === k}
          disabled={busy}
          onclick={() => ((tab = k), (result = error = ''))}
          data-testid={`export-tab-${k}`}
        >
          {t(`export.tab.${k}`)}
        </button>
      {/each}
    </div>

    {#if tab === 'sheets'}
      <p class="hint">{t('export.sheetsHelp')}</p>
      <div class="seg three" role="radiogroup" aria-label={t('export.scope')}>
        {#each ['one', 'section', 'all'] as const as k (k)}
          <button
            role="radio"
            aria-checked={scopeKind === k}
            class:sel={scopeKind === k}
            disabled={busy}
            onclick={() => (scopeKind = k)}
            data-testid={`export-scope-${k}`}
          >
            {t(`export.scope.${k}`)}
          </button>
        {/each}
      </div>
      {#if scopeKind === 'one'}
        <label class="field">
          <span>{t('export.performer')}</span>
          <select bind:value={pid} disabled={busy} data-testid="export-performer">
            {#each project.performers as p (p.id)}<option value={p.id}>{performerTitle(p)}</option>{/each}
          </select>
        </label>
      {:else if scopeKind === 'section'}
        <label class="field">
          <span>{t('export.section')}</span>
          <select bind:value={sid} disabled={busy} data-testid="export-section">
            {#each project.sections as s (s.id)}<option value={s.id}>{s.name}</option>{/each}
          </select>
        </label>
      {/if}
    {:else if tab === 'overview'}
      <p class="hint">{t('export.overviewHelp')}</p>
      <label class="check">
        <input type="checkbox" bind:checked={paths} disabled={busy} data-testid="export-paths" />
        <span>{t('export.paths')}</span>
      </label>
    {:else}
      <p class="hint">{t('export.fileHelp')}</p>
      <label class="check">
        <input
          type="checkbox"
          bind:checked={withAudio}
          disabled={busy || !hasAudio}
          data-testid="export-audio"
        />
        <span>{hasAudio ? t('export.withAudio') : t('export.noAudio')}</span>
      </label>
      <label class="check">
        <input type="checkbox" bind:checked={forStudents} disabled={busy} data-testid="export-students" />
        <span>{t('export.forStudents')}</span>
      </label>
      {#if forStudents}<p class="hint" data-testid="export-students-help">
          {t('export.forStudentsHelp')}
        </p>{/if}
      <label class="check">
        <input
          type="checkbox"
          bind:checked={withTemplates}
          disabled={busy || forStudents}
          data-testid="export-templates"
        />
        <span>{t('export.withTemplates')}</span>
      </label>
      {#if project.bandId}
        <label class="check">
          <input
            type="checkbox"
            bind:checked={withBand}
            disabled={busy || forStudents}
            data-testid="export-band"
          />
          <span>{t('export.withBand')}</span>
        </label>
      {/if}
    {/if}

    {#if tab !== 'file'}
      <div class="seg" role="radiogroup" aria-label={t('settings.pageSize')}>
        {#each ['letter', 'a4'] as const as k (k)}
          <button
            role="radio"
            aria-checked={settings.pageSize === k}
            class:sel={settings.pageSize === k}
            disabled={busy}
            onclick={() => settings.setPageSize(k)}
            data-testid={`export-page-${k}`}
          >
            {k === 'letter' ? 'Letter' : 'A4'}
          </button>
        {/each}
      </div>
    {/if}

    {#if progress}
      <div class="prog" data-testid="export-progress" role="status">
        <progress max={progress.total} value={progress.done}></progress>
        <span>{t('export.working', { done: progress.done, total: progress.total })}</span>
      </div>
    {/if}
    {#if error}<p class="err" role="alert" data-testid="export-error">{error}</p>{/if}
    {#if result}<p class="ok" role="status" data-testid="export-done">
        {t('export.done', { name: result })}
      </p>{/if}

    <div class="actions">
      {#if busy}
        <button class="btn" onclick={cancel} data-testid="export-cancel">{t('export.cancel')}</button>
      {:else}
        <button class="btn" onclick={onclose} data-testid="export-close">{t('common.close')}</button>
        {#if tab === 'file'}
          <button class="btn" onclick={json} data-testid="export-json">{t('export.json')}</button>
        {/if}
        {#if canShare}
          <button class="btn" disabled={!canGo} onclick={() => run(true)} data-testid="export-share">
            {t('export.share')}
          </button>
        {/if}
        <button class="btn primary" disabled={!canGo} onclick={() => run(false)} data-testid="export-go">
          {t('export.download')}
        </button>
      {/if}
    </div>
  </div>
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    background: #000a;
    display: grid;
    place-items: end center;
    z-index: 40;
  }
  .dialog {
    width: min(520px, 100%);
    max-height: 100%;
    overflow: auto;
    padding: 20px;
    display: grid;
    gap: 14px;
    grid-template-columns: minmax(0, 1fr);
    border-radius: 24px 24px 0 0;
  }
  @media (min-width: 600px) {
    .backdrop {
      place-items: center;
    }
    .dialog {
      border-radius: 24px;
    }
  }
  .hint {
    color: var(--muted);
    font-size: 0.9rem;
  }
  .seg {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }
  .seg.three {
    grid-template-columns: repeat(3, 1fr);
  }
  .seg button {
    min-height: 48px;
    border-radius: 12px;
    border: 2px solid var(--line);
    background: var(--bg);
    font-weight: 600;
    padding: 0 6px;
  }
  .seg button.sel {
    border-color: var(--gold);
    color: var(--gold-text);
  }
  select {
    min-height: 48px;
    border-radius: 12px;
    border: 1px solid var(--line);
    background: var(--bg);
    padding: 0 12px;
  }
  .prog {
    display: grid;
    gap: 6px;
  }
  progress {
    width: 100%;
    height: 14px;
    accent-color: var(--gold);
  }
  .err {
    color: var(--danger-text);
  }
  .ok {
    color: var(--gold-text);
    overflow-wrap: anywhere;
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    justify-content: flex-end;
  }
</style>
