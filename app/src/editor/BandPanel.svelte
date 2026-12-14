<script lang="ts">
  import type { EditorStore } from '../lib/editorState.svelte';
  import { bandStore } from '../lib/storage';
  import { bandFromProject, bandTotal, diffBand, type Band } from '../lib/bands';
  import { makeNameOf } from '../lib/bandUi';
  import { t } from '../lib/settings.svelte';

  let { store }: { store: EditorStore } = $props();

  let mode = $state<'' | 'apply' | 'save'>('');
  let bands = $state<Band[]>([]);
  let pick = $state('');
  let removeExtras = $state(false);
  let confirming = $state(false);
  let saveName = $state('');
  let note = $state('');
  const nameOf = $derived(makeNameOf(t));

  const band = $derived(bands.find((b) => b.id === pick));
  const diff = $derived(band ? diffBand(store.project, band) : undefined);
  const rowName = (id: string) => {
    const sec = store.project.sections.find((s) => s.id === id);
    return sec?.name ?? nameOf(id);
  };

  /** On a phone the form opens under the fold: bring the card (and its diff) to the top of the sheet. */
  function reveal(node: HTMLElement) {
    node.scrollIntoView({ block: 'start', behavior: 'auto' });
  }

  async function open(m: 'apply' | 'save') {
    note = '';
    confirming = false;
    removeExtras = false;
    mode = mode === m ? '' : m;
    if (mode === 'apply') {
      bands = await bandStore.list();
      pick = bands.find((b) => b.id === store.project.bandId)?.id ?? bands[0]?.id ?? '';
    }
    if (mode === 'save') saveName = store.project.name;
  }

  function apply() {
    if (!band || !diff) return;
    if (removeExtras && diff.removeTotal > 0 && !confirming) {
      confirming = true;
      return;
    }
    store.applyBand($state.snapshot(band) as Band, nameOf, removeExtras);
    note = t('band.applied');
    mode = '';
    confirming = false;
  }

  async function save() {
    const name = saveName.trim();
    if (!name) return;
    const b = bandFromProject($state.snapshot(store.project) as typeof store.project, name);
    await bandStore.put(b, b.createdAt);
    note = t('band.saved', { name });
    mode = '';
  }
</script>

<div class="band" data-testid="band-panel">
  <div class="btns2">
    <button
      class="btn"
      onclick={() => open('apply')}
      aria-expanded={mode === 'apply'}
      data-testid="band-apply-open"
    >
      {t('band.apply')}
    </button>
    <button
      class="btn"
      onclick={() => open('save')}
      disabled={!store.project.performers.length}
      aria-expanded={mode === 'save'}
      data-testid="band-save-open"
    >
      {t('band.saveAs')}
    </button>
  </div>
  {#if note}<p class="muted" role="status" data-testid="band-panel-note">{note}</p>{/if}

  {#if mode === 'apply'}
    <div class="card box" data-testid="band-apply" use:reveal>
      {#if !bands.length}
        <p class="muted">{t('band.noBands')}</p>
      {:else}
        <label class="field">
          <span>{t('create.band')}</span>
          <select
            bind:value={pick}
            onchange={() => ((removeExtras = false), (confirming = false))}
            data-testid="band-apply-pick"
          >
            {#each bands as b (b.id)}<option value={b.id}>{b.name} ({bandTotal(b)})</option>{/each}
          </select>
        </label>
        {#if diff}
          <p class="sum" data-testid="band-diff">
            {t('band.diff', { add: diff.addTotal, remove: removeExtras ? diff.removeTotal : 0 })}
          </p>
          <ul class="rows">
            {#each diff.rows as r (r.instrument)}
              <li data-testid="band-diff-row">
                <span class="n">{rowName(r.instrument)}</span>
                <span class="muted">{r.have} → {r.want}</span>
                {#if r.add}<b class="add">+{r.add}</b>{/if}
                {#if r.remove}<b class="rem" class:off={!removeExtras}>−{r.remove}</b>{/if}
              </li>
            {/each}
          </ul>
          {#if diff.removeTotal > 0}
            <label class="check">
              <input
                type="checkbox"
                bind:checked={removeExtras}
                onchange={() => (confirming = false)}
                data-testid="band-remove-extras"
              />
              <span>{t('band.removeOptIn', { n: diff.removeTotal })}</span>
            </label>
          {/if}
          {#if confirming}
            <p class="warn" role="alert" data-testid="band-remove-confirm">
              {t('band.removeConfirm', { n: diff.removeTotal })}
            </p>
          {/if}
          {#if diff.addTotal === 0 && !(removeExtras && diff.removeTotal)}
            <p class="muted">{t('band.nothingToDo')}</p>
          {/if}
          <button
            class="btn primary"
            onclick={apply}
            disabled={diff.addTotal === 0 && !(removeExtras && diff.removeTotal)}
            data-testid="band-apply-go"
          >
            {confirming ? t('band.removeYes', { n: diff.removeTotal }) : t('band.applyGo')}
          </button>
        {/if}
      {/if}
    </div>
  {:else if mode === 'save'}
    <form
      class="card box"
      onsubmit={(e) => {
        e.preventDefault();
        void save();
      }}
      data-testid="band-save"
      use:reveal
    >
      <label class="field">
        <span>{t('band.name')}</span>
        <input bind:value={saveName} maxlength="80" data-testid="band-save-name" />
      </label>
      <button class="btn primary" type="submit" disabled={!saveName.trim()} data-testid="band-save-go">
        {t('common.save')}
      </button>
    </form>
  {/if}
</div>

<style>
  .band {
    display: grid;
    gap: 10px;
  }
  .btns2 {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }
  .box {
    padding: 12px;
    display: grid;
    gap: 10px;
  }
  .sum {
    font-weight: 700;
  }
  .rows {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 6px;
  }
  .rows li {
    display: flex;
    gap: 10px;
    align-items: baseline;
  }
  .n {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .add {
    color: #7bdc65;
  }
  .rem {
    color: var(--danger-text);
  }
  .rem.off {
    opacity: 0.45;
    text-decoration: line-through;
  }
  .warn {
    color: var(--danger-text);
    font-weight: 600;
  }
  select,
  input:not([type='checkbox']) {
    min-height: 48px;
    border-radius: 12px;
    border: 1px solid var(--line);
    background: var(--bg);
    padding: 0 12px;
    width: 100%;
    box-sizing: border-box;
  }
</style>
