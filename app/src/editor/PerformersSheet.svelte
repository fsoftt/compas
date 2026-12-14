<script lang="ts">
  import type { EditorStore } from '../lib/editorState.svelte';
  import { INSTRUMENT_PRESETS, presetById } from '../lib/presets';
  import { t } from '../lib/settings.svelte';
  import BandPanel from './BandPanel.svelte';

  let { store }: { store: EditorStore } = $props();

  let instrument = $state('trumpet');
  let count = $state(8);
  let prefix = $state('T');
  let color = $state('#ff5a5f');
  let query = $state('');

  function pick(id: string) {
    instrument = id;
    const sec = store.project.sections.find((s) => s.id === id);
    const pre = presetById(id);
    prefix = sec?.prefix ?? pre?.prefix ?? 'P';
    color = sec?.color ?? pre?.color ?? '#ffffff';
  }
  const name = (id: string) => {
    const sec = store.project.sections.find((s) => s.id === id);
    return presetById(id) ? t(`inst.${id}`) : (sec?.name ?? id);
  };

  function add() {
    const n = Math.max(1, Math.min(200, Math.round(Number(count) || 1)));
    store.addPerformers(instrument, n, { prefix, color, name: name(instrument) });
  }

  const list = $derived.by(() => {
    const q = query.trim().toLowerCase();
    return store.project.performers.filter(
      (p) =>
        !q ||
        p.label.toLowerCase().includes(q) ||
        name(p.section ?? '')
          .toLowerCase()
          .includes(q),
    );
  });
  const single = $derived(
    store.selection.length === 1
      ? store.project.performers.find((p) => p.id === store.selection[0])
      : undefined,
  );
</script>

<div class="stack">
  <h2>{t('perf.add')}</h2>
  <div class="grid2">
    <label class="field">
      <span>{t('perf.instrument')}</span>
      <select value={instrument} onchange={(e) => pick(e.currentTarget.value)} data-testid="perf-instrument">
        {#each INSTRUMENT_PRESETS as p (p.id)}
          <option value={p.id}>{t(`inst.${p.id}`)}</option>
        {/each}
      </select>
    </label>
    <label class="field">
      <span>{t('perf.count')}</span>
      <input type="number" min="1" max="200" bind:value={count} data-testid="perf-count" />
    </label>
    <label class="field">
      <span>{t('perf.prefix')}</span>
      <input type="text" maxlength="4" bind:value={prefix} data-testid="perf-prefix" />
    </label>
    <label class="field">
      <span>{t('perf.color')}</span>
      <input type="color" bind:value={color} data-testid="perf-color" />
    </label>
  </div>
  <button class="btn primary" onclick={add} data-testid="perf-add">{t('perf.addBtn', { n: count })}</button>

  <h2>{t('band.panel')}</h2>
  <BandPanel {store} />

  <h2>{t('perf.list', { n: store.project.performers.length })}</h2>
  <input
    class="search"
    type="search"
    placeholder={t('perf.search')}
    aria-label={t('perf.search')}
    bind:value={query}
    data-testid="perf-search"
  />

  {#if single}
    <div class="card edit" data-testid="perf-edit">
      <label class="field">
        <span>{t('perf.label')}</span>
        <input
          type="text"
          maxlength="8"
          value={single.label}
          onchange={(e) =>
            e.currentTarget.value.trim() &&
            store.editPerformer(single.id, { label: e.currentTarget.value.trim() })}
          data-testid="perf-label"
        />
      </label>
      <label class="field">
        <span>{t('perf.person')}</span>
        <input
          type="text"
          maxlength="60"
          value={single.name ?? ''}
          onchange={(e) =>
            store.editPerformer(single.id, { name: e.currentTarget.value.trim() || undefined })}
          data-testid="perf-person-input"
        />
      </label>
      <label class="field">
        <span>{t('perf.section')}</span>
        <select
          value={single.section}
          onchange={(e) => {
            const sec = store.project.sections.find((s) => s.id === e.currentTarget.value);
            if (sec)
              store.editPerformer(single.id, { section: sec.id, instrument: sec.id, color: sec.color });
          }}
        >
          {#each store.project.sections as s (s.id)}
            <option value={s.id}>{name(s.id)}</option>
          {/each}
        </select>
      </label>
      <button class="btn danger" onclick={() => store.removePerformer(single.id)} data-testid="perf-delete">
        {t('common.delete')}
      </button>
    </div>
  {/if}

  <ul class="list" data-testid="perf-list">
    {#each list as p (p.id)}
      <li>
        <button
          class="item"
          class:sel={store.selection.includes(p.id)}
          onclick={() => store.select([p.id])}
          data-testid="perf-item"
        >
          <span class="swatch" style:background={p.color}></span>
          <b>{p.label}</b>
          {#if p.name}<span data-testid="perf-person">{p.name}</span>{/if}
          <span class="muted">{name(p.section ?? '')}</span>
        </button>
      </li>
    {:else}
      <li class="muted empty">{t('perf.empty')}</li>
    {/each}
  </ul>
</div>
