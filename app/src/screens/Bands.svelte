<script lang="ts">
  import { bandStore } from '../lib/storage';
  import { deleteBandAndAudio } from '../lib/audioStore';
  import { bandTotal, emptyBand, entrySection, type Band } from '../lib/bands';
  import { makeNameOf } from '../lib/bandUi';
  import { exportBands, commitBandImport, parseBandImport, toBlob, shareOrDownload } from '../lib/projectIO';
  import { BAND_MIME } from '../lib/bandFile';
  import { newId } from '../lib/model';
  import { ImportError } from '../lib/compasFile';
  import { t } from '../lib/settings.svelte';
  import { go } from '../lib/router.svelte';
  import { focusTrap } from '../lib/focusTrap';

  const nameOf = $derived(makeNameOf(t));
  let bands = $state<Band[]>([]);
  let loaded = $state(false);
  let menuFor = $state<string | null>(null);
  let deleting = $state<Band | null>(null);
  let exporting = $state<Band | null>(null);
  let withAudio = $state(true);
  let busy = $state(false);
  let note = $state('');
  let noteErr = $state(false);
  let importInput = $state<HTMLInputElement>();
  let opener: HTMLElement | null = null;
  const getOpener = () => opener;

  async function refresh() {
    bands = await bandStore.list();
    loaded = true;
  }
  void refresh();

  async function create() {
    const b = emptyBand(t('band.defaultName'));
    await bandStore.put(b, b.createdAt);
    go(`#/bands/${b.id}`);
  }
  async function duplicate(b: Band) {
    menuFor = null;
    // pieces are shared with the original (same audio ids): the copy owns its own piece records only
    const copy: Band = {
      ...structuredClone($state.snapshot(b) as Band),
      id: newId(),
      name: `${b.name} ${t('band.copySuffix')}`,
      createdAt: Date.now(),
    };
    copy.pieces = copy.pieces?.map((p) => ({ ...p, id: newId() }));
    await bandStore.put(copy);
    await refresh();
  }
  async function doDelete() {
    if (deleting) await deleteBandAndAudio(deleting.id);
    deleting = null;
    await refresh();
  }

  async function runExport() {
    const b = exporting;
    if (!b) return;
    busy = true;
    note = '';
    try {
      const ex = await exportBands([$state.snapshot(b) as Band], withAudio);
      const bytes = (await ex.job.promise).bytes;
      await shareOrDownload(toBlob(bytes, BAND_MIME), ex.filename, b.name);
      exporting = null;
    } catch {
      note = t('band.exportErr');
      noteErr = true;
    } finally {
      busy = false;
    }
  }

  async function pickImport(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const f = input.files?.[0];
    input.value = '';
    if (!f) return;
    busy = true;
    note = '';
    noteErr = false;
    try {
      const n = await commitBandImport(await parseBandImport(f));
      note = n ? t('band.imported', { n }) : t('band.importNone');
      await refresh();
    } catch (err) {
      noteErr = true;
      note =
        err instanceof ImportError && err.code === 'tooBig' ? t('import.err.tooBig') : t('band.importErr');
    } finally {
      busy = false;
    }
  }
  function onKey(e: KeyboardEvent) {
    if (e.key !== 'Escape') return;
    if (deleting) deleting = null;
    else if (exporting) exporting = null;
    else menuFor = null;
  }
</script>

<svelte:window onkeydown={onKey} />

<section class="page" data-testid="bands-page">
  <header>
    <h1>{t('band.title')}</h1>
    <input
      bind:this={importInput}
      type="file"
      accept=".compasband,application/zip,application/json"
      class="hidden"
      onchange={pickImport}
      data-testid="band-import-file"
    />
    <button class="btn" onclick={() => importInput?.click()} disabled={busy} data-testid="band-import">
      {t('band.import')}
    </button>
  </header>

  {#if note}
    <p class:err={noteErr} class="note" role="status" data-testid="band-note">{note}</p>
  {/if}

  {#if loaded && bands.length === 0}
    <div class="empty" data-testid="bands-empty">
      <svg
        viewBox="0 0 24 24"
        width="64"
        height="64"
        fill="none"
        stroke="currentColor"
        stroke-width="1.6"
        aria-hidden="true"
      >
        <circle cx="9" cy="8" r="3" /><circle cx="17" cy="9" r="2.5" /><path
          d="M3 20c0-3.5 2.7-6 6-6s6 2.5 6 6M15.5 14.5c3 0 5.5 2 5.5 5"
        />
      </svg>
      <h2>{t('band.empty.title')}</h2>
      <p>{t('band.empty.text')}</p>
      <p class="example">{t('band.empty.example')}</p>
    </div>
  {:else}
    <ul>
      {#each bands as b (b.id)}
        <li class="card" data-testid="band-item">
          <button class="open" onclick={() => go(`#/bands/${b.id}`)}>
            <strong>{b.name}</strong>
            <small>
              {t('band.summary', {
                n: bandTotal(b),
                s: b.entries.length,
                p: b.pieces?.length ?? 0,
              })}
            </small>
            <span class="chips">
              {#each b.entries.slice(0, 8) as e (e.instrument)}
                <span class="chip">
                  <i style:background={entrySection(e, nameOf).color}></i>{e.count}
                  {entrySection(e, nameOf).name}
                </span>
              {/each}
            </span>
          </button>
          <button
            class="btn icon"
            aria-label={t('band.menu')}
            data-testid="band-menu"
            onclick={(e) => {
              opener = e.currentTarget;
              menuFor = menuFor === b.id ? null : b.id;
            }}
          >
            ⋮
          </button>
          {#if menuFor === b.id}
            <div class="menu card">
              <button onclick={() => duplicate(b)} data-testid="band-duplicate">{t('band.duplicate')}</button>
              <button
                onclick={() => {
                  exporting = b;
                  menuFor = null;
                }}
                data-testid="band-export"
              >
                {t('band.export')}
              </button>
              <button
                onclick={() => {
                  deleting = b;
                  menuFor = null;
                }}
                data-testid="band-delete"
              >
                {t('common.delete')}
              </button>
            </div>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}

  <button class="fab btn primary" onclick={create} data-testid="band-new">+ {t('band.new')}</button>
</section>

{#if deleting}
  <div class="backdrop" use:focusTrap={getOpener}>
    <div class="dialog card" role="alertdialog" aria-modal="true" data-testid="band-confirm">
      <p>{t('band.deleteConfirm', { name: deleting.name })}</p>
      <div class="actions">
        <button class="btn" onclick={() => (deleting = null)}>{t('common.cancel')}</button>
        <button class="btn danger" onclick={doDelete} data-testid="band-confirm-delete">
          {t('common.delete')}
        </button>
      </div>
    </div>
  </div>
{/if}

{#if exporting}
  <div class="backdrop" use:focusTrap={getOpener}>
    <div class="dialog card" role="dialog" aria-modal="true" data-testid="band-export-dialog">
      <h2>{t('band.exportTitle', { name: exporting.name })}</h2>
      {#if exporting.pieces?.some((p) => p.audioId)}
        <label class="check">
          <input type="checkbox" bind:checked={withAudio} disabled={busy} data-testid="band-export-audio" />
          <span>{t('band.withAudio')}</span>
        </label>
      {/if}
      <div class="actions">
        <button class="btn" onclick={() => (exporting = null)} disabled={busy}>{t('common.cancel')}</button>
        <button class="btn primary" onclick={runExport} disabled={busy} data-testid="band-export-go">
          {t('band.export')}
        </button>
      </div>
    </div>
  </div>
{/if}

<style>
  .page {
    padding: 20px 16px 96px;
    max-width: 760px;
    width: 100%;
    margin: 0 auto;
    position: relative;
  }
  header {
    margin-bottom: 16px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }
  .hidden {
    display: none;
  }
  h1 {
    font-size: 1.6rem;
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 12px;
  }
  li {
    position: relative;
    display: flex;
    align-items: center;
    padding: 6px 6px 6px 0;
  }
  .open {
    flex: 1;
    min-width: 0;
    min-height: 64px;
    text-align: left;
    background: none;
    border: 0;
    padding: 10px 16px;
    display: grid;
    gap: 6px;
  }
  small {
    color: var(--muted);
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: 0.75rem;
    padding: 2px 8px;
    border-radius: 99px;
    background: var(--surface-2);
    border: 1px solid var(--line);
  }
  .chip i {
    width: 10px;
    height: 10px;
    border-radius: 50%;
    border: 1px solid #0008;
  }
  .menu {
    position: absolute;
    right: 60px;
    top: 8px;
    z-index: 5;
    display: grid;
    padding: 4px;
  }
  .menu button {
    min-height: 44px;
    padding: 0 16px;
    background: none;
    border: 0;
    text-align: left;
  }
  .empty {
    display: grid;
    justify-items: center;
    gap: 10px;
    text-align: center;
    padding: 40px 8px;
    color: var(--muted);
  }
  .empty h2 {
    color: var(--text);
  }
  .example {
    color: var(--text);
    background: var(--surface-2);
    border: 1px dashed var(--line);
    border-radius: 12px;
    padding: 10px 14px;
  }
  .note {
    margin-bottom: 12px;
    color: var(--muted);
  }
  .note.err {
    color: var(--danger-text);
  }
  .fab {
    position: fixed;
    right: 16px;
    bottom: calc(var(--nav-h) + 16px + env(safe-area-inset-bottom));
    box-shadow: 0 8px 24px #0006;
    z-index: 4;
  }
  .backdrop {
    position: fixed;
    inset: 0;
    background: #000a;
    display: grid;
    place-items: end center;
    z-index: 20;
  }
  .dialog {
    width: min(520px, 100%);
    padding: 20px;
    display: grid;
    gap: 16px;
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
  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 10px;
  }
  .btn:disabled {
    opacity: 0.5;
  }
</style>
