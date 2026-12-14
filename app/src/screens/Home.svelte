<script lang="ts">
  import { listProjects, saveProject, renameProject, bandStore } from '../lib/storage';
  import { bandTotal, projectFromBand, type Band } from '../lib/bands';
  import { makeNameOf } from '../lib/bandUi';
  import { deleteProjectAndAudio } from '../lib/audioStore';
  import {
    createProject,
    defaultVenue,
    venueSize,
    stepsToMeters,
    type Project,
    type VenueType,
  } from '../lib/model';
  import { t, settings } from '../lib/settings.svelte';
  import { go } from '../lib/router.svelte';
  import { duplicateProject } from '../lib/projectIO';
  import { importer } from '../lib/importer.svelte';
  import { focusTrap } from '../lib/focusTrap';
  import { validateVenueDims, rangeOf, type DimField } from '../lib/validation';
  import { listReceivedShows, removeReceivedShow } from '../lib/shows';
  import type { ReceivedShow } from '../lib/storage';

  let projects = $state<Project[]>([]);
  let loaded = $state(false);
  let creating = $state(false);
  let name = $state('');
  let vtype = $state<VenueType>('street');
  let width = $state(16);
  let length = $state(400);
  let depth = $state(32);
  let bandList = $state<Band[]>([]);
  let bandId = $state('');
  let pieceId = $state('');
  const pickedBand = $derived(bandList.find((b) => b.id === bandId));
  let menuFor = $state<string | null>(null);
  let renaming = $state<Project | null>(null);
  let renameValue = $state('');
  let deleting = $state<Project | null>(null);
  let exporting = $state<Project | null>(null);
  let sharing = $state<Project | null>(null);
  let importInput = $state<HTMLInputElement>();
  let openInput = $state<HTMLInputElement>();
  let received = $state<ReceivedShow[]>([]);
  let removing = $state('');
  let opener: HTMLElement | null = null;
  const getOpener = () => opener;

  async function refresh() {
    projects = await listProjects();
    received = await listReceivedShows();
    loaded = true;
  }
  async function removeShow(s: ReceivedShow) {
    if (removing !== s.id) {
      removing = s.id; // first tap asks, second removes (the audio goes with it)
      return;
    }
    removing = '';
    await removeReceivedShow(s.id);
    await refresh();
  }
  function pickOpen(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const f = input.files?.[0];
    input.value = '';
    if (f) void importer.view(f);
  }
  refresh();
  $effect(() => {
    void importer.version;
    void refresh();
  });
  async function doDuplicate(p: Project) {
    menuFor = null;
    await duplicateProject(p.id, t('project.copySuffix'));
    await refresh();
  }
  function pickImport(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const f = input.files?.[0];
    input.value = '';
    if (f) void importer.handle(f);
  }

  function openCreate() {
    name = '';
    vtype = 'street';
    width = 16;
    length = 400;
    creating = true;
    depth = 32;
    bandId = '';
    pieceId = '';
    void bandStore.list().then((l) => (bandList = l));
  }

  function pickType(tp: VenueType) {
    vtype = tp;
    if (tp === 'stage') width = 48;
    if (tp === 'street') width = 16;
  }

  let errors = $derived(validateVenueDims(vtype, { width, length, depth }));
  let invalid = $derived(Object.keys(errors).length > 0);
  const fieldFor = (k: 'width' | 'length' | 'depth'): DimField =>
    k === 'length'
      ? 'streetLength'
      : vtype === 'street'
        ? 'streetWidth'
        : k === 'width'
          ? 'stageWidth'
          : 'stageDepth';
  const errText = (k: 'width' | 'length' | 'depth') => {
    const e = errors[k];
    if (!e) return '';
    return t(`create.err.${e}`, rangeOf(fieldFor(k)));
  };

  let busy = false;
  function onKey(e: KeyboardEvent) {
    if (e.key !== 'Escape') return;
    if (creating) creating = false;
    else if (renaming) renaming = null;
    else if (deleting) deleting = null;
    else if (menuFor) menuFor = null;
  }
  function autofocus(node: HTMLElement) {
    node.focus();
  }

  async function create(e: Event) {
    e.preventDefault();
    if (busy || invalid) return;
    busy = true;
    const v = defaultVenue(vtype);
    if (v.type === 'street') {
      v.width = width;
      v.length = length;
    } else if (v.type === 'stage') {
      v.width = width;
      v.depth = depth;
    }
    const pname = name.trim() || t(`venue.${vtype}`);
    const band = $state.snapshot(bandList.find((b) => b.id === bandId)) as Band | undefined;
    const p = band
      ? projectFromBand(
          band,
          pname,
          v,
          makeNameOf(t),
          band.pieces?.find((x) => x.id === pieceId),
        )
      : createProject(pname, v);
    try {
      await saveProject(p);
    } finally {
      busy = false;
    }
    creating = false;
    go(`#/p/${p.id}`);
  }

  async function doRename(e: Event) {
    e.preventDefault();
    if (renaming && renameValue.trim()) await renameProject(renaming.id, renameValue);
    renaming = null;
    await refresh();
  }
  async function doDelete() {
    if (deleting) await deleteProjectAndAudio(deleting.id);
    deleting = null;
    await refresh();
  }
  const fmt = (ts: number) => new Date(ts).toLocaleDateString(settings.lang);
  const size = (p: Project) => {
    const s = venueSize(p.venue);
    return t('venue.size', {
      w: Math.round(s.w),
      h: Math.round(s.h),
      wm: Math.round(stepsToMeters(s.w)),
      hm: Math.round(stepsToMeters(s.h)),
    });
  };
</script>

<svelte:window onkeydown={onKey} />

<section class="page">
  <header>
    <h1>{t('home.title')}</h1>
    <input
      bind:this={importInput}
      type="file"
      accept=".compas,application/zip"
      class="hidden"
      onchange={pickImport}
      data-testid="import-file"
    />
    <button class="btn" onclick={() => importInput?.click()} data-testid="import-btn">
      {t('import.button')}
    </button>
  </header>

  <div class="openrow">
    <input
      bind:this={openInput}
      type="file"
      accept=".compas,application/x-compas+zip,application/zip,application/octet-stream"
      class="hidden"
      onchange={pickOpen}
      data-testid="open-file"
    />
    <button class="btn" onclick={() => openInput?.click()} data-testid="open-file-btn">
      {t('home.openFile')}
    </button>
    <small>{t('home.openFileHelp')}</small>
  </div>

  {#if loaded && projects.length === 0}
    <div class="empty" data-testid="empty">
      <svg viewBox="0 0 200 120" width="220" aria-hidden="true">
        <rect
          x="4"
          y="4"
          width="192"
          height="112"
          rx="14"
          fill="none"
          stroke="var(--line)"
          stroke-width="2"
          stroke-dasharray="6 6"
        />
        {#each [[50, 40, '#f5b82e'], [80, 40, '#7c5cff'], [110, 40, '#e63950'], [140, 40, '#f5b82e'], [50, 80, '#7c5cff'], [80, 80, '#e63950'], [110, 80, '#f5b82e'], [140, 80, '#7c5cff']] as [cx, cy, c]}
          <circle cx={cx as number} cy={cy as number} r="8" fill={c as string} />
        {/each}
      </svg>
      <h2>{t('home.empty.title')}</h2>
      <p>{t('home.empty.text')}</p>
    </div>
  {:else}
    <ul>
      {#each projects as p (p.id)}
        <li class="card" data-testid="project-item">
          <button class="open" onclick={() => go(`#/p/${p.id}`)}>
            <span class="badge {p.venue.type}">{t(`venue.${p.venue.type}`)}</span>
            <strong>{p.name}</strong>
            <small>{size(p)} · {t('home.updated', { date: fmt(p.updatedAt) })}</small>
          </button>
          <button
            class="btn icon"
            aria-label="menu"
            data-testid="project-menu"
            onclick={(e) => {
              opener = e.currentTarget;
              menuFor = menuFor === p.id ? null : p.id;
            }}
          >
            ⋮
          </button>
          {#if menuFor === p.id}
            <div class="menu card">
              <button
                onclick={() => {
                  renaming = p;
                  renameValue = p.name;
                  menuFor = null;
                }}
                data-testid="rename"
              >
                {t('project.rename')}
              </button>
              <button
                onclick={() => {
                  menuFor = null;
                  go(`#/p/${p.id}/sheet`);
                }}
                data-testid="open-sheet"
              >
                {t('project.mySheet')}
              </button>
              <button onclick={() => doDuplicate(p)} data-testid="duplicate">
                {t('project.duplicate')}
              </button>
              <button
                onclick={() => {
                  exporting = p;
                  menuFor = null;
                }}
                data-testid="export"
              >
                {t('project.export')}
              </button>
              <button
                onclick={() => {
                  sharing = p;
                  menuFor = null;
                }}
                data-testid="share"
              >
                {t('share.open')}
              </button>
              <button
                onclick={() => {
                  deleting = p;
                  menuFor = null;
                }}
                data-testid="delete"
              >
                {t('project.delete')}
              </button>
            </div>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}

  {#if received.length > 0}
    <section class="received" data-testid="received">
      <h2>{t('home.received')}</h2>
      <ul>
        {#each received as s (s.id)}
          <li class="card" data-testid="received-item">
            <button
              class="open"
              onclick={() => go(`#/s/${encodeURIComponent(s.id)}`)}
              data-testid="received-open"
            >
              <span class="badge viewer">{t('viewer.readonly')}</span>
              <strong>{s.name}</strong>
              <small>
                {t('home.received.info', { n: s.project.performers.length, date: fmt(s.receivedAt) })}{s.audio
                  ? ` · ${t('home.received.audio')}`
                  : ''}
              </small>
            </button>
            <button
              class="btn"
              class:danger={removing === s.id}
              onclick={() => removeShow(s)}
              onblur={() => (removing = '')}
              data-testid="received-remove"
            >
              {removing === s.id ? t('home.received.confirm') : t('home.received.remove')}
            </button>
          </li>
        {/each}
      </ul>
    </section>
  {/if}

  <button
    class="fab btn primary"
    onclick={(e) => {
      opener = e.currentTarget;
      openCreate();
    }}
    data-testid="new-project"
  >
    + {t('home.new')}
  </button>
</section>

{#if exporting}
  {#await import('./ExportDialog.svelte') then { default: ExportDialog }}
    <ExportDialog project={exporting} onclose={() => (exporting = null)} />
  {/await}
{/if}

{#if sharing}
  {#await import('./ShareDialog.svelte') then { default: ShareDialog }}
    <ShareDialog project={sharing} onclose={() => (sharing = null)} />
  {/await}
{/if}

{#if creating}
  <div class="backdrop" role="dialog" aria-modal="true" tabindex="-1" use:focusTrap={getOpener}>
    <form class="dialog card" onsubmit={create} data-testid="create-dialog">
      <h2>{t('create.title')}</h2>
      <label class="field">
        <span>{t('create.name')}</span>
        <input
          use:autofocus
          bind:value={name}
          placeholder={t('create.namePlaceholder')}
          data-testid="name-input"
        />
      </label>
      <div class="field">
        <span>{t('create.venue')}</span>
        <div class="venues" role="radiogroup">
          {#each ['street', 'field', 'stage'] as const as tp}
            <button
              type="button"
              role="radio"
              aria-checked={vtype === tp}
              class="vcard"
              class:sel={vtype === tp}
              onclick={() => pickType(tp)}
              data-testid="venue-{tp}"
            >
              <svg viewBox="0 0 80 50" width="80" aria-hidden="true">
                {#if tp === 'street'}
                  <rect x="2" y="18" width="76" height="14" fill="#2a2a33" /><rect
                    x="2"
                    y="15"
                    width="76"
                    height="3"
                    fill="#8a8a99"
                  /><rect x="2" y="32" width="76" height="3" fill="#8a8a99" /><path
                    d="M2 25H78"
                    stroke="#f5b82e"
                    stroke-dasharray="4 3"
                  />
                {:else if tp === 'field'}
                  <rect
                    x="2"
                    y="6"
                    width="76"
                    height="38"
                    fill="#1f6b3a"
                  />{#each [14, 26, 38, 40, 52, 64] as x}<path
                      d="M{x} 6V44"
                      stroke="#fff"
                      opacity=".7"
                    />{/each}
                {:else}
                  <rect
                    x="6"
                    y="6"
                    width="68"
                    height="38"
                    fill="#211e3a"
                    stroke="#7c5cff"
                    stroke-width="2"
                  />{#each [18, 30, 42, 54] as x}<path d="M{x} 6V44" stroke="#2f2b52" />{/each}
                {/if}
              </svg>
              <span>{t(`venue.${tp}`)}</span>
            </button>
          {/each}
        </div>
      </div>
      {#if bandList.length}
        <div
          class="row"
          style:grid-template-columns={pickedBand?.pieces?.length ? undefined : 'minmax(0, 1fr)'}
        >
          <label class="field">
            <span>{t('create.band')}</span>
            <select bind:value={bandId} onchange={() => (pieceId = '')} data-testid="create-band">
              <option value="">{t('create.bandNone')}</option>
              {#each bandList as b (b.id)}
                <option value={b.id}>{b.name} ({bandTotal(b)})</option>
              {/each}
            </select>
          </label>
          {#if pickedBand?.pieces?.length}
            <label class="field">
              <span>{t('create.piece')}</span>
              <select bind:value={pieceId} data-testid="create-piece">
                <option value="">{t('create.pieceNone')}</option>
                {#each pickedBand.pieces as p (p.id)}
                  <option value={p.id}>{p.title}</option>
                {/each}
              </select>
            </label>
          {/if}
        </div>
      {/if}
      {#if vtype === 'street' || vtype === 'stage'}
        <div class="row">
          <label class="field">
            <span>{t('create.width')}</span><input
              type="number"
              inputmode="numeric"
              bind:value={width}
              aria-invalid={errors.width ? 'true' : undefined}
              aria-describedby={errors.width ? 'err-width' : undefined}
              data-testid="width-input"
            />
            {#if errors.width}<small class="err" id="err-width" role="alert" data-testid="width-error">
                {errText('width')}
              </small>{/if}
          </label>
          {#if vtype === 'street'}
            <label class="field">
              <span>{t('create.length')}</span><input
                type="number"
                inputmode="numeric"
                bind:value={length}
                aria-invalid={errors.length ? 'true' : undefined}
                aria-describedby={errors.length ? 'err-length' : undefined}
                data-testid="length-input"
              />
              {#if errors.length}<small class="err" id="err-length" role="alert" data-testid="length-error">
                  {errText('length')}
                </small>{/if}
            </label>
          {:else}
            <label class="field">
              <span>{t('create.depth')}</span><input
                type="number"
                inputmode="numeric"
                bind:value={depth}
                aria-invalid={errors.depth ? 'true' : undefined}
                aria-describedby={errors.depth ? 'err-depth' : undefined}
                data-testid="depth-input"
              />
              {#if errors.depth}<small class="err" id="err-depth" role="alert" data-testid="depth-error">
                  {errText('depth')}
                </small>{/if}
            </label>
          {/if}
        </div>
      {:else}
        <p class="muted">{t('venue.fieldDesc')}</p>
      {/if}
      <div class="actions">
        <button type="button" class="btn" onclick={() => (creating = false)}>{t('create.cancel')}</button>
        <button type="submit" class="btn primary" data-testid="create-submit" disabled={invalid}>
          {t('create.submit')}
        </button>
      </div>
    </form>
  </div>
{/if}

{#if renaming}
  <div class="backdrop" role="dialog" aria-modal="true" tabindex="-1" use:focusTrap={getOpener}>
    <form class="dialog card" onsubmit={doRename}>
      <h2>{t('project.rename')}</h2>
      <label class="field">
        <span>{t('create.name')}</span><input
          use:autofocus
          bind:value={renameValue}
          data-testid="rename-input"
        />
      </label>
      <div class="actions">
        <button type="button" class="btn" onclick={() => (renaming = null)}>{t('common.cancel')}</button>
        <button type="submit" class="btn primary" data-testid="rename-submit">{t('common.save')}</button>
      </div>
    </form>
  </div>
{/if}

{#if deleting}
  <div class="backdrop" use:focusTrap={getOpener}>
    <div class="dialog card" role="alertdialog" aria-modal="true" data-testid="confirm-dialog">
      <p>{t('project.deleteConfirm', { name: deleting.name })}</p>
      <div class="actions">
        <button class="btn" onclick={() => (deleting = null)}>{t('common.cancel')}</button>
        <button class="btn danger" onclick={doDelete} data-testid="confirm-delete">
          {t('common.delete')}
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
    min-height: 64px;
    text-align: left;
    background: none;
    border: 0;
    padding: 10px 16px;
    display: grid;
    gap: 4px;
  }
  small {
    color: var(--muted);
  }
  .badge {
    justify-self: start;
    font-size: 0.7rem;
    font-weight: 700;
    padding: 2px 10px;
    border-radius: 99px;
    background: var(--purple-strong);
    color: #fff;
  }
  .openrow {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 4px 12px;
    margin: -4px 0 16px;
  }
  .received {
    margin-top: 28px;
    display: grid;
    gap: 10px;
  }
  .received h2 {
    font-size: 1.15rem;
  }
  .received li {
    gap: 8px;
  }
  .badge.viewer {
    background: var(--surface-2);
    color: var(--muted);
    border: 1px solid var(--line);
  }
  .btn.danger {
    color: var(--danger-text);
    border-color: var(--danger-text);
  }
  .badge.street {
    background: var(--crimson-strong);
  }
  .badge.field {
    background: var(--green-strong);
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
    padding: 48px 0;
    color: var(--muted);
  }
  .empty h2 {
    color: var(--text);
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
    max-height: 100%;
    overflow: auto;
    padding: 20px;
    display: grid;
    gap: 16px;
    grid-template-columns: minmax(0, 1fr);
    border-radius: 24px 24px 0 0;
  }
  .dialog :global(.field),
  .dialog :global(input),
  .vcard {
    min-width: 0;
  }
  .dialog :global(input),
  .dialog :global(select) {
    width: 100%;
    box-sizing: border-box;
  }
  .dialog :global(select) {
    min-height: 48px;
    border-radius: 12px;
    border: 1px solid var(--line);
    background: var(--bg);
    padding: 0 12px;
  }
  @media (min-width: 600px) {
    .backdrop {
      place-items: center;
    }
    .dialog {
      border-radius: 24px;
    }
  }
  .venues {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 8px;
  }
  .vcard {
    background: var(--bg);
    border: 2px solid var(--line);
    border-radius: 14px;
    min-height: 96px;
    padding: 8px 4px;
    display: grid;
    justify-items: center;
    align-content: center;
    gap: 6px;
    font-size: 0.75rem;
  }
  .vcard.sel {
    border-color: var(--gold);
  }
  .row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    gap: 12px;
  }
  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 10px;
  }
  .err {
    color: var(--danger-text);
  }
  .field input[aria-invalid='true'] {
    border-color: var(--danger-text);
  }
  .btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
  .muted {
    color: var(--muted);
  }
</style>
