<script lang="ts">
  import type { EditorStore } from '../lib/editorState.svelte';
  import { t } from '../lib/settings.svelte';

  let { store }: { store: EditorStore } = $props();
  let open = $state(false);
  let confirming = $state(false);
  const sets = $derived(store.project.sets);

  let chips = $state<HTMLDivElement>();
  $effect(() => {
    if (!store.editable) open = false;
  });
  $effect(() => {
    void store.curSet;
    confirming = false;
  });
  // keep the current set visible in the strip (many sets overflow on a phone)
  $effect(() => {
    void store.curSet;
    void sets.length;
    chips?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({
      inline: 'nearest',
      block: 'nearest',
    });
  });
</script>

<div class="sets" data-testid="sets-strip">
  <div class="chips" role="tablist" aria-label={t('sets.title')} bind:this={chips}>
    {#each sets as s, i (s.id)}
      <button
        class="chip"
        class:sel={i === store.curSet}
        role="tab"
        aria-selected={i === store.curSet}
        onclick={() => store.goSet(i)}
        data-testid="set-chip"
      >
        <b>{s.name}</b>
        <small>{s.counts}c</small>
      </button>
    {/each}
  </div>
  <button
    class="tbtn"
    aria-label={t('sets.add')}
    disabled={!store.editable}
    title={t('sets.add')}
    onclick={() => store.addSet()}
    data-testid="set-add"
  >
    ＋
  </button>
  <button
    class="tbtn"
    class:sel={open}
    aria-label={t('sets.edit')}
    title={t('sets.edit')}
    aria-expanded={open}
    disabled={!store.editable}
    onclick={() => (open = !open)}
    data-testid="set-edit"
  >
    ⋯
  </button>

  {#if open}
    <div class="setpanel card" data-testid="set-panel">
      <label class="field">
        <span>{t('sets.name')}</span>
        <input
          type="text"
          maxlength="40"
          value={store.set.name}
          onchange={(e) => store.renameSet(e.currentTarget.value)}
          data-testid="set-name"
        />
      </label>
      <label class="field">
        <span>{t('sets.counts')}</span>
        <input
          type="number"
          min="1"
          max="999"
          value={store.set.counts}
          onchange={(e) => store.setCounts(Number(e.currentTarget.value))}
          data-testid="set-counts"
        />
      </label>
      <label class="field">
        <span>{t('sets.hold')}</span>
        <input
          type="number"
          min="0"
          max="999"
          value={store.set.hold}
          onchange={(e) => store.setHold(Number(e.currentTarget.value))}
          data-testid="set-hold"
        />
      </label>
      <div class="btns">
        <button
          class="btn"
          disabled={store.curSet === 0}
          onclick={() => store.moveSet(-1)}
          data-testid="set-left"
        >
          ◀ {t('sets.moveEarlier')}
        </button>
        <button
          class="btn"
          disabled={store.curSet >= sets.length - 1}
          onclick={() => store.moveSet(1)}
          data-testid="set-right"
        >
          {t('sets.moveLater')} ▶
        </button>
        <button
          class="btn"
          onclick={() => store.duplicateSet(t('sets.copySuffix'))}
          data-testid="set-duplicate"
        >
          {t('sets.duplicate')}
        </button>
        {#if confirming}
          <button
            class="btn danger"
            onclick={() => {
              store.deleteSet();
              confirming = false;
            }}
            data-testid="set-delete-confirm"
          >
            {t('sets.deleteConfirm')}
          </button>
        {:else}
          <button
            class="btn"
            disabled={sets.length <= 1}
            onclick={() => (confirming = true)}
            data-testid="set-delete"
          >
            {t('sets.delete')}
          </button>
        {/if}
      </div>
    </div>
  {/if}
</div>
