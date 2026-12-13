<script lang="ts">
  import type { EditorStore } from '../lib/editorState.svelte';
  import {
    alignPoints,
    bounds,
    center,
    DEG,
    distributePoints,
    flipPoints,
    rotatePoints,
    scalePoints,
    type AlignKind,
    type Pt,
  } from '../lib/geometry';
  import { clampPoint } from '../lib/snap';
  import { venueSize } from '../lib/model';
  import { t } from '../lib/settings.svelte';

  let { store }: { store: EditorStore } = $props();

  const n = $derived(store.selection.length);

  function apply(label: string, fn: (pts: Pt[], c: Pt) => Pt[]) {
    const pos = store.positions();
    const ids = store.selection.filter((id) => pos[id]);
    if (!ids.length) return;
    const pts = ids.map((id) => pos[id]);
    const c = center(bounds(pts)!);
    const { w, h } = venueSize(store.project.venue);
    const out = fn(pts, c).map((p) => clampPoint(p, w, h));
    store.moveTo(Object.fromEntries(ids.map((id, i) => [id, out[i]])), label);
  }
  const rot = (deg: number) => apply('rotate', (p, c) => rotatePoints(p, c, deg * DEG));
  const scale = (k: number) => apply('scale', (p, c) => scalePoints(p, c, k));
  const align = (k: AlignKind) => apply('align', (p) => alignPoints(p, k));

  const aligns: { k: AlignKind; icon: string }[] = [
    { k: 'left', icon: '⇤' },
    { k: 'center', icon: '↔' },
    { k: 'right', icon: '⇥' },
    { k: 'top', icon: '⤒' },
    { k: 'middle', icon: '↕' },
    { k: 'bottom', icon: '⤓' },
  ];
</script>

<div class="stack" data-testid="transform-sheet">
  <h2>{t('tf.title', { n })}</h2>
  <div class="btns">
    <button class="btn" disabled={n < 2} onclick={() => rot(-15)} data-testid="rot-minus">⟲ 15°</button>
    <button class="btn" disabled={n < 2} onclick={() => rot(15)} data-testid="rot-plus">⟳ 15°</button>
    <button class="btn" disabled={n < 2} onclick={() => scale(0.9)} data-testid="scale-down">− 10%</button>
    <button class="btn" disabled={n < 2} onclick={() => scale(1.1)} data-testid="scale-up">+ 10%</button>
  </div>
  <h3>{t('tf.flip')}</h3>
  <div class="btns">
    <button
      class="btn"
      disabled={n < 2}
      onclick={() => apply('flip', (p, c) => flipPoints(p, c, 'h'))}
      data-testid="flip-h"
    >
      {t('tf.flipH')}
    </button>
    <button
      class="btn"
      disabled={n < 2}
      onclick={() => apply('flip', (p, c) => flipPoints(p, c, 'v'))}
      data-testid="flip-v"
    >
      {t('tf.flipV')}
    </button>
  </div>
  <h3>{t('tf.align')}</h3>
  <div class="btns six">
    {#each aligns as a (a.k)}
      <button
        class="btn"
        disabled={n < 2}
        aria-label={t(`tf.align.${a.k}`)}
        title={t(`tf.align.${a.k}`)}
        onclick={() => align(a.k)}
        data-testid={`align-${a.k}`}
      >
        {a.icon}
      </button>
    {/each}
  </div>
  <h3>{t('tf.distribute')}</h3>
  <div class="btns">
    <button
      class="btn"
      disabled={n < 3}
      onclick={() => apply('distribute', (p) => distributePoints(p, 'h'))}
      data-testid="dist-h"
    >
      {t('tf.distH')}
    </button>
    <button
      class="btn"
      disabled={n < 3}
      onclick={() => apply('distribute', (p) => distributePoints(p, 'v'))}
      data-testid="dist-v"
    >
      {t('tf.distV')}
    </button>
  </div>
  <p class="muted">{t('tf.hint')}</p>
</div>
