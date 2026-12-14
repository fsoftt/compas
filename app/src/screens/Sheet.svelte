<script lang="ts">
  import { loadProject } from '../lib/recovery';
  import type { Project } from '../lib/model';
  import { go } from '../lib/router.svelte';
  import { t } from '../lib/settings.svelte';
  import { buildPerformerSheet, performerSubtitle, rowText } from '../lib/sheets';
  import { drawWindow } from '../lib/venueDraw';
  import VenueSvg, { type SvgDot } from '../editor/VenueSvg.svelte';

  // `shared`: a project that is not stored (the link viewer); `onback` replaces the trip back to the editor.
  let {
    id,
    performer,
    shared,
    onback,
  }: { id: string; performer?: string; shared?: Project; onback?: () => void } = $props();

  let project = $state<Project>();
  let missing = $state(false);
  // svelte-ignore state_referenced_locally
  let pid = $state(performer ?? '');
  let onlySection = $state(false);
  let exporting = $state(false);

  // svelte-ignore state_referenced_locally
  void (shared ? Promise.resolve(shared) : loadProject(id)).then((p) => {
    if (!p) missing = true;
    else {
      project = p;
      if (!p.performers.some((x) => x.id === pid)) pid = p.performers[0]?.id ?? '';
    }
  });

  const me = $derived(project?.performers.find((x) => x.id === pid));
  const sheet = $derived(project && pid ? buildPerformerSheet(project, pid) : undefined);
  const visible = $derived.by(() => {
    if (!project || !me) return [];
    return project.performers.filter((p) => p.id !== me.id && (!onlySection || p.section === me.section));
  });

  function dotsFor(index: number): SvgDot[] {
    if (!project || !me) return [];
    const set = project.sets[index];
    const out: SvgDot[] = [];
    for (const p of visible) {
      const pos = set.positions[p.id];
      if (pos) out.push({ x: pos.x, y: pos.y, color: p.color });
    }
    const mine = set.positions[me.id];
    if (mine) out.push({ x: mine.x, y: mine.y, color: me.color, hl: true });
    return out;
  }
  const winFor = (index: number, from: { x: number; y: number } | null) => {
    const set = project!.sets[index];
    const pts = dotsFor(index).map((d) => ({ x: d.x, y: d.y }));
    if (from) pts.push(from);
    return drawWindow(project!.venue, set ? pts : []);
  };
</script>

<section class="page" data-testid="sheet-screen">
  <header class="noprint">
    <button
      class="btn icon"
      aria-label={t('project.back')}
      onclick={() => (onback ? onback() : go(`#/p/${id}`))}
      data-testid="sheet-back"
    >
      ←
    </button>
    <h1>{t('sheet.title')}</h1>
  </header>

  {#if missing}
    <p class="muted">{t('sheet.missing')}</p>
  {:else if project}
    {#if project.performers.length === 0}
      <p class="muted" data-testid="sheet-empty">{t('sheet.noPerformers')}</p>
    {:else}
      <div class="controls noprint">
        <label class="field">
          <span>{t('export.performer')}</span>
          <select bind:value={pid} data-testid="sheet-performer">
            {#each project.performers as p (p.id)}<option value={p.id}>{p.label}</option>{/each}
          </select>
        </label>
        <label class="check">
          <input type="checkbox" bind:checked={onlySection} data-testid="sheet-only-section" />
          <span>{t('sheet.onlySection')}</span>
        </label>
        <div class="btns">
          <button class="btn" onclick={() => window.print()} data-testid="sheet-print">
            {t('sheet.print')}
          </button>
          <button class="btn primary" onclick={() => (exporting = true)} data-testid="sheet-pdf">
            {t('sheet.pdf')}
          </button>
        </div>
      </div>

      {#if me}
        <div class="who" data-testid="sheet-who">
          <span class="swatch" style:background={me.color}></span>
          <div>
            <h2 data-testid="sheet-label">{me.label}</h2>
            <p class="muted">{project.name} · {performerSubtitle(project, me, t)}</p>
          </div>
        </div>
      {/if}

      <ol class="rows">
        {#each sheet?.rows ?? [] as r (r.setId)}
          {@const tx = rowText(r, t)}
          <li class="card row" data-testid="sheet-row">
            <div class="info">
              <h3 data-testid="sheet-set">{r.name}</h3>
              <p class="meta" data-testid="sheet-when">
                {t('sheet.measureShort', { m: r.measure })} ·
                {r.counts === null ? t('pdf.start') : t('pdf.counts', { n: r.counts })}{r.hold > 0
                  ? ` · ${t('sheet.hold', { n: r.hold })}`
                  : ''}
              </p>
              <p data-testid="sheet-coord-x">{tx.x}</p>
              <p data-testid="sheet-coord-y">{tx.y}</p>
              {#if r.step}
                <p class="meta">
                  <b data-testid="sheet-step">{tx.step}</b> · <span data-testid="sheet-path">{tx.path}</span>
                </p>
              {/if}
            </div>
            <div class="map">
              <VenueSvg
                venue={project.venue}
                win={winFor(r.index, r.from)}
                dots={dotsFor(r.index)}
                from={r.from}
                ctrl={r.path === 'curve' ? project.sets[r.index].positions[pid]?.ctrl : undefined}
                label={`${r.name}: ${tx.x}; ${tx.y}`}
              />
            </div>
          </li>
        {/each}
      </ol>
    {/if}
  {/if}
</section>

{#if exporting && project}
  {#await import('./ExportDialog.svelte') then { default: ExportDialog }}
    <ExportDialog {project} performerId={pid} onclose={() => (exporting = false)} />
  {/await}
{/if}

<style>
  .page {
    padding: 12px 16px 28px;
    max-width: 900px;
    width: 100%;
    margin: 0 auto;
    display: grid;
    gap: 14px;
    align-content: start;
  }
  header {
    display: flex;
    align-items: center;
    gap: 12px;
  }
  h1 {
    font-size: 1.4rem;
  }
  .muted,
  .meta {
    color: var(--muted);
  }
  .controls {
    display: grid;
    gap: 10px;
  }
  .controls select {
    min-height: 48px;
    border-radius: 12px;
    border: 1px solid var(--line);
    background: var(--bg);
    padding: 0 12px;
  }
  .check {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 44px;
  }
  .check input {
    width: 24px;
    height: 24px;
  }
  .btns {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
  }
  .who {
    display: flex;
    gap: 12px;
    align-items: center;
  }
  .swatch {
    width: 36px;
    height: 36px;
    border-radius: 50%;
    border: 2px solid var(--text);
    flex: none;
  }
  .who h2 {
    font-size: 1.8rem;
  }
  .rows {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 12px;
  }
  .row {
    padding: 14px;
    display: grid;
    gap: 12px;
    grid-template-columns: minmax(0, 1fr);
    break-inside: avoid;
  }
  .info {
    display: grid;
    gap: 4px;
    align-content: start;
  }
  .info h3 {
    font-size: 1.15rem;
  }
  @media (min-width: 640px) {
    .row {
      grid-template-columns: minmax(0, 1fr) minmax(0, 1.2fr);
      align-items: start;
    }
  }
  @media print {
    .noprint {
      display: none !important;
    }
    .page {
      padding: 0;
      max-width: none;
    }
    .row {
      background: #fff;
      color: #000;
      border-color: #999;
      grid-template-columns: 1fr 1.2fr;
    }
    .muted,
    .meta {
      color: #333;
    }
    .swatch {
      border-color: #000;
      print-color-adjust: exact;
      -webkit-print-color-adjust: exact;
    }
  }
</style>
