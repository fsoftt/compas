<script lang="ts">
  import type { EditorStore } from '../lib/editorState.svelte';
  import { t } from '../lib/settings.svelte';

  let { store }: { store: EditorStore } = $props();
  let open = $state(false);
  let confirming = $state(false);
  // the anchor field shows the measure the set starts on now (and can be typed over)
  let anchorMeasure = $derived(store.tempo.positionAtCount(store.tl.arrive[store.curSet] ?? 0).measure);
  let anchorErr = $state(false);
  const sets = $derived(store.project.sets);

  let chips = $state<HTMLDivElement>();
  $effect(() => {
    if (!store.editable) open = false;
  });
  $effect(() => {
    void store.curSet;
    confirming = false;
    anchorErr = false;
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
        <small title={t('music.setStarts', { m: store.setMeasureLabels[i] })}>
          {s.counts}c · {t('music.measureShort')}{store.setMeasureLabels[i]}{store.anchorBroken[i]
            ? ' ⚠'
            : ''}
        </small>
        {#if store.collide?.bySet[i]}
          <span
            class="issue"
            role="img"
            aria-label={t('collide.badge', { n: store.collide.bySet[i] })}
            data-testid="set-issues"
          >
            ⚠{store.collide.bySet[i]}
          </span>
        {/if}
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
      <div class="anchor" data-testid="set-anchor">
        <p class="muted" data-testid="set-measure">
          {t('music.setStarts', { m: store.setMeasureLabels[store.curSet] })}
        </p>
        <div class="arow">
          <label class="field">
            <span>{t('music.anchorAt')}</span>
            <input
              type="number"
              min="1"
              max="9999"
              bind:value={anchorMeasure}
              data-testid="set-anchor-measure"
            />
          </label>
          <button
            class="btn"
            onclick={() => (anchorErr = !store.anchorSet(store.curSet, anchorMeasure))}
            data-testid="set-anchor-apply"
          >
            {t('music.anchor')}
          </button>
        </div>
        {#if store.curSet > 0 && store.set.anchorMeasure !== undefined}
          <div class="pin" data-testid="set-anchored" title={t('music.anchoredHint')}>
            <span class="muted">{t('music.anchoredAt', { m: store.set.anchorMeasure })}</span>
            <button
              class="btn"
              onclick={() => store.releaseAnchor(store.curSet)}
              data-testid="set-anchor-release"
            >
              {t('music.anchorRelease')}
            </button>
          </div>
        {/if}
        {#if store.anchorBroken[store.curSet]}
          <p class="err" role="alert" data-testid="set-anchor-broken">
            {t('music.anchorBroken', { m: store.set.anchorMeasure ?? 0 })}
          </p>
        {/if}
        {#if anchorErr}
          <p class="err" role="alert" data-testid="set-anchor-error">{t('music.anchorErr')}</p>
        {/if}
      </div>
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

<style>
  .anchor {
    display: grid;
    gap: 6px;
  }
  .pin {
    display: flex;
    gap: 8px;
    align-items: center;
    justify-content: space-between;
  }
  .arow {
    display: flex;
    gap: 8px;
    align-items: end;
  }
  .arow .field {
    flex: 1;
  }
  .err {
    color: var(--danger-text);
    font-size: 0.9rem;
  }
</style>
