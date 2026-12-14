<script lang="ts">
  import type { AnalysisClient } from '../lib/analysisClient';
  import type { EditorStore } from '../lib/editorState.svelte';
  import { ASSIGN_MODES, assignTargets, isOptimal, type AssignMode } from '../lib/shapeApply';
  import { center } from '../lib/geometry';
  import {
    currentSpacing,
    defaultShape,
    setSpacing,
    shapeTargets,
    type ShapeKind,
    type ShapeState,
  } from '../lib/shapeTool';
  import { venueSize } from '../lib/model';
  import { t } from '../lib/settings.svelte';
  import { defaultRegion, screenToWorld, type View } from '../lib/viewport';

  let {
    store,
    shape = $bindable(),
    getView,
    canvasSize,
    client,
    onclose,
  }: {
    store: EditorStore;
    shape: ShapeState | null;
    getView: () => View;
    canvasSize: () => { w: number; h: number };
    client: AnalysisClient;
    onclose: () => void;
  } = $props();

  let order = $state<AssignMode>('selection');
  let avoid = $state(false);
  let busy = $state(false);
  const n = $derived(store.selection.length);
  const kinds: ShapeKind[] = ['line', 'block', 'arc', 'circle'];

  function start(kind: ShapeKind) {
    const b = store.selectionBounds();
    let c = b ? center(b) : null;
    if (!c) {
      const cs = canvasSize();
      c = screenToWorld(getView(), cs.w / 2, cs.h / 2);
      if (!Number.isFinite(c.x)) c = center(defaultRegion(store.project.venue));
    }
    shape = defaultShape(kind, c, Math.max(2, n), shape?.spacing ?? 2);
  }
  $effect(() => {
    if (!shape || shape.kind === 'template') start('line');
  });

  const spacing = $derived(shape ? Math.round(currentSpacing(shape, n) * 100) / 100 : 2);

  async function apply() {
    if (!shape || !n || busy) return;
    const ids = store.orderedSelection(order === 'label' ? 'label' : 'selection');
    const { w, h } = venueSize(store.project.venue);
    const pts = shapeTargets(shape, ids.length, store.project.settings.snap, w, h);
    busy = true;
    try {
      const targets = await assignTargets(client, store.project, store.positions(), ids, pts, order, avoid);
      store.moveTo(targets, 'shape');
      shape = null;
      onclose();
    } finally {
      busy = false;
    }
  }
  function cancel() {
    shape = null;
    onclose();
  }
</script>

<div class="stack" data-testid="shapes-sheet">
  <h2>{t('shape.title', { n })}</h2>
  <div class="seg four">
    {#each kinds as k (k)}
      <button class:sel={shape?.kind === k} onclick={() => start(k)} data-testid={`shape-${k}`}>
        {t(`shape.${k}`)}
      </button>
    {/each}
  </div>
  {#if shape}
    <p class="muted">{t(`shape.hint.${shape.kind}`)}</p>
    <div class="grid2">
      {#if shape.kind !== 'arc'}
        <label class="field">
          <span>{t('shape.spacing')}</span>
          <input
            type="number"
            min="0.5"
            step="0.5"
            value={spacing}
            onchange={(e) =>
              shape && (shape = setSpacing(shape, Number(e.currentTarget.value), Math.max(2, n)))}
            data-testid="shape-spacing"
          />
        </label>
      {/if}
      {#if shape.kind === 'block'}
        <label class="field">
          <span>{t('shape.rows')}</span>
          <input type="number" min="1" max="60" bind:value={shape.rows} data-testid="shape-rows" />
        </label>
        <label class="field">
          <span>{t('shape.cols')}</span>
          <input type="number" min="1" max="60" bind:value={shape.cols} data-testid="shape-cols" />
        </label>
      {/if}
      <label class="field">
        <span>{t('shape.order')}</span>
        <select bind:value={order} data-testid="shape-assign">
          {#each ASSIGN_MODES as m (m)}
            <option value={m}>
              {t(m === 'selection' || m === 'label' ? `shape.order.${m}` : `tpl.assign.${m}`)}
            </option>
          {/each}
        </select>
      </label>
      {#if isOptimal(order)}
        <label class="check">
          <input type="checkbox" bind:checked={avoid} data-testid="shape-avoid" />
          <span>{t('tpl.avoidCross')}</span>
        </label>
      {/if}
    </div>
  {/if}
  <div class="btns">
    <button class="btn" onclick={cancel} data-testid="shape-cancel">{t('common.cancel')}</button>
    <button class="btn primary" disabled={!n || busy} onclick={apply} data-testid="shape-apply">
      {t('shape.apply')}
    </button>
  </div>
</div>
