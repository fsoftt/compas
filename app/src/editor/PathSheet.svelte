<script lang="ts">
  import { MAX_HANDLES, type EditorStore } from '../lib/editorState.svelte';
  import { formatStep, MAX_STRIDE, overMaxCount, type StepLevel } from '../lib/animation';
  import { LEVEL_COLOR } from '../lib/sceneRenderer';
  import { t } from '../lib/settings.svelte';

  let { store }: { store: EditorStore } = $props();

  const first = $derived(store.curSet === 0);
  const n = $derived(store.selection.length);
  const infos = $derived.by(() => {
    void store.rev;
    return store.stepInfos();
  });
  const sel = $derived(store.selection.filter((id) => store.set.positions[id]));
  const curved = $derived(sel.filter((id) => store.set.positions[id].path === 'curve'));
  const allCurved = $derived(sel.length > 0 && curved.length === sel.length);
  const hidden = $derived.by(() => {
    void store.rev;
    void store.selection.length;
    return store.hiddenHandles();
  });
  const over = $derived(overMaxCount(infos));
  const single = $derived(n === 1 ? infos[store.selection[0]] : undefined);
  const levels: StepLevel[] = ['ok', 'fast', 'over'];
  const maxPer5 = Math.round((8 / MAX_STRIDE) * 10) / 10;
</script>

<div class="stack" data-testid="path-sheet">
  {#if first}
    <h2>{t('sheet.path')}</h2>
    <p class="muted">{t('path.first')}</p>
  {:else}
    <h2>{t('path.title', { n })}</h2>
    {#if n === 0}
      <p class="muted">{t('path.none')}</p>
    {/if}
    <div class="btns">
      <button
        class="btn"
        class:sel={allCurved}
        aria-pressed={allCurved}
        disabled={n === 0}
        onclick={() => store.setCurved(store.selection, !allCurved)}
        data-testid="path-curve"
      >
        {t('path.curve')}
      </button>
      <button
        class="btn"
        disabled={curved.length === 0}
        onclick={() => store.setCurved(store.selection, false)}
        data-testid="path-straight"
      >
        {t('path.straight')}
      </button>
    </div>
    {#if curved.length}<p class="muted">{t('path.hint')}</p>{/if}
    {#if hidden > 0}
      <p class="muted" data-testid="path-handles-cap">
        {t('path.handlesCap', { shown: MAX_HANDLES, n: curved.length })}
      </p>
    {/if}
    {#if single}
      <h3>{t('path.step')}</h3>
      <p class="step" data-testid="path-step">
        <span class="swatch" style:background={LEVEL_COLOR[single.level]}></span>
        {formatStep(single, t)}
      </p>
    {/if}
    <p class:warn={over > 0} data-testid="path-summary">
      {over > 0 ? t('path.overMax', { n: over, max: maxPer5 }) : t('path.allOk')}
    </p>
    <ul class="legend">
      {#each levels as l (l)}
        <li><span class="swatch" style:background={LEVEL_COLOR[l]}></span>{t(`anim.level.${l}`)}</li>
      {/each}
    </ul>
  {/if}
</div>

<style>
  .step {
    display: flex;
    align-items: center;
    gap: 10px;
    font-weight: 600;
  }
  .warn {
    color: var(--danger-text);
    font-weight: 600;
  }
  .legend {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 4px;
    font-size: 0.85rem;
    color: var(--muted);
  }
  .legend li {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .swatch {
    width: 18px;
    height: 18px;
    border-radius: 50%;
    border: 2px solid rgba(0, 0, 0, 0.6);
    flex: none;
  }
  .btn.sel {
    border-color: var(--gold);
  }
</style>
