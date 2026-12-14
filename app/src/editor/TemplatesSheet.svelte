<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import type { AnalysisClient } from '../lib/analysisClient';
  import type { EditorStore } from '../lib/editorState.svelte';
  import { center, dist, type Pt } from '../lib/geometry';
  import { newId, venueSize } from '../lib/model';
  import { clampPoint } from '../lib/snap';
  import { collideSettingsOf } from '../lib/collisions';
  import { pairsWithin } from '../lib/spatialHash';
  import { defaultTemplateShape, shapeTargets, templateFrame, type ShapeState } from '../lib/shapeTool';
  import { ASSIGN_MODES, assignTargets, type AssignMode } from '../lib/shapeApply';
  import { templateStore, type StoredTemplate } from '../lib/storage';
  import {
    builtinTemplates,
    suggestWidth,
    templateFromFormation,
    textTemplate,
    type Template,
  } from '../lib/templates';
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

  type Group = 'shape' | 'letter' | 'digit' | 'text' | 'custom';
  const groups: Group[] = ['shape', 'letter', 'digit', 'text', 'custom'];
  let group = $state<Group>('shape');
  let text = $state('NGL');
  let customs = $state<StoredTemplate[]>([]);
  let mode = $state<AssignMode>('optimal');
  let avoid = $state(true);
  let busy = $state(false);
  let saveName = $state('');
  let msg = $state('');

  const n = $derived(store.selection.length);
  const all = builtinTemplates();
  const list = $derived(group === 'custom' || group === 'text' ? [] : all.filter((x) => x.group === group));
  const frame = $derived(shape?.kind === 'template' ? templateFrame(shape) : null);
  const textTpl = $derived(textTemplate(text));
  /** Performers that would end closer to someone than the review's minimum distance at the current size. */
  const tight = $derived.by(() => {
    if (!shape || shape.kind !== 'template' || n < 2) return { n: 0, d: 0 };
    const { w, h } = venueSize(store.project.venue);
    const pts = shapeTargets(shape, n, store.project.settings.snap, w, h);
    const d = collideSettingsOf(store.project).minDist;
    const bad: Record<number, true> = {};
    for (const [i, j] of pairsWithin(
      pts.map((p) => p.x),
      pts.map((p) => p.y),
      d,
    )) {
      bad[i] = bad[j] = true;
    }
    return { n: Object.keys(bad).length, d };
  });

  onMount(() => {
    if (shape && shape.kind !== 'template') shape = null;
    void templateStore.list().then((l) => (customs = l));
  });

  const label = (tpl: Template) =>
    tpl.group === 'shape' ? t(`tpl.name.${tpl.id}`) : tpl.group === 'custom' ? tpl.name : tpl.name;

  /** Largest width that keeps the template inside the venue. */
  function fitWidth(tpl: Template, w: number): number {
    const v = venueSize(store.project.venue);
    return Math.max(4, Math.min(w, v.w * 0.92, v.h * 0.92 * Math.max(0.02, tpl.aspect)));
  }

  function startCenter(): Pt {
    const b = store.selectionBounds();
    let c: Pt | null = b ? center(b) : null;
    if (!c) {
      const cs = canvasSize();
      c = screenToWorld(getView(), cs.w / 2, cs.h / 2);
      if (!Number.isFinite(c.x)) c = center(defaultRegion(store.project.venue));
    }
    const v = venueSize(store.project.venue);
    return clampPoint(c, v.w, v.h);
  }

  function pick(tpl: Template, keep = false) {
    const fill = !!tpl.outline && (keep ? !!shape?.fill : false);
    const prev = keep && shape?.kind === 'template' ? shape : null;
    const c = prev ? prev.pts[0] : startCenter();
    const next = defaultTemplateShape(tpl, c, Math.max(2, n), fill);
    const width = fitWidth(tpl, templateFrame(next).width);
    const angle = prev ? templateFrame(prev).angle : 0;
    shape = {
      ...next,
      pts: [c, { x: c.x + (Math.cos(angle) * width) / 2, y: c.y + (Math.sin(angle) * width) / 2 }],
    };
    msg = '';
  }
  function useText() {
    if (textTpl) pick(textTpl, true);
  }
  $effect(() => {
    // the word is drawn as it is typed
    // only the word (or the tab) redraws it: reading `shape` here would undo every width, angle and handle edit
    if (group === 'text' && textTpl) untrack(useText);
  });

  function setWidth(w: number) {
    if (!shape || !(w >= 2)) return;
    const [c] = shape.pts;
    const a = templateFrame(shape).angle;
    shape = { ...shape, pts: [c, { x: c.x + (Math.cos(a) * w) / 2, y: c.y + (Math.sin(a) * w) / 2 }] };
  }
  function setAngle(deg: number) {
    if (!shape || !Number.isFinite(deg)) return;
    const [c, e] = shape.pts;
    const r = dist(c, e);
    const a = (deg * Math.PI) / 180;
    shape = { ...shape, pts: [c, { x: c.x + Math.cos(a) * r, y: c.y + Math.sin(a) * r }] };
  }
  function setFill(on: boolean) {
    if (!shape?.tpl) return;
    const [c, e] = shape.pts;
    const a = Math.atan2(e.y - c.y, e.x - c.x);
    const w = fitWidth(shape.tpl, suggestWidth(shape.tpl, Math.max(2, n), on, 2));
    shape = {
      ...shape,
      fill: on,
      pts: [c, { x: c.x + (Math.cos(a) * w) / 2, y: c.y + (Math.sin(a) * w) / 2 }],
    };
  }

  async function apply() {
    if (!shape || !n || busy) return;
    const ids = store.orderedSelection(mode === 'label' ? 'label' : 'selection');
    const { w, h } = venueSize(store.project.venue);
    const pts = shapeTargets(shape, ids.length, store.project.settings.snap, w, h);
    busy = true;
    try {
      const targets = await assignTargets(client, store.project, store.positions(), ids, pts, mode, avoid);
      store.moveTo(targets, 'template');
      shape = null;
      onclose();
    } catch {
      msg = t('tpl.textEmpty');
    } finally {
      busy = false;
    }
  }
  function cancel() {
    shape = null;
    onclose();
  }

  async function save() {
    const pos = store.positions();
    const pts = store.selection.map((id) => pos[id]).filter(Boolean);
    if (pts.length < 2) return;
    const name = saveName.trim() || t('tpl.defaultName');
    const tpl: StoredTemplate = { ...templateFromFormation(newId(), name, pts), createdAt: Date.now() };
    await templateStore.put(tpl);
    customs = [tpl, ...customs];
    saveName = '';
    group = 'custom';
    msg = t('tpl.saved');
  }
  async function remove(c: StoredTemplate) {
    await templateStore.delete(c.id);
    customs = customs.filter((x) => x.id !== c.id);
    if (shape?.tpl?.id === c.id) shape = null;
  }
</script>

<div class="stack" data-testid="templates-sheet">
  <h2>{t('tpl.title', { n })}</h2>
  {#if n === 0}<p class="muted" data-testid="tpl-needsel">{t('tpl.needSel')}</p>{/if}

  <div class="seg five" role="tablist" aria-label={t('sheet.templates')}>
    {#each groups as g (g)}
      <button
        role="tab"
        aria-selected={group === g}
        class:sel={group === g}
        onclick={() => (group = g)}
        data-testid={`tpl-group-${g}`}
      >
        {t(`tpl.group.${g}`)}
      </button>
    {/each}
  </div>

  {#if group === 'text'}
    <label class="field">
      <span>{t('tpl.textLabel')}</span>
      <input
        type="text"
        maxlength="24"
        placeholder={t('tpl.textPlaceholder')}
        bind:value={text}
        data-testid="tpl-text"
      />
    </label>
    <p class="muted">{textTpl ? t('tpl.textHint') : t('tpl.textEmpty')}</p>
  {:else if group === 'custom'}
    {#if customs.length === 0}
      <p class="muted" data-testid="tpl-nocustom">{t('tpl.noCustom')}</p>
    {/if}
    <ul class="custom" data-testid="tpl-customs">
      {#each customs as c (c.id)}
        <li>
          <button
            class="cell wide"
            class:sel={shape?.tpl?.id === c.id}
            onclick={() => pick(c)}
            data-testid="tpl-custom"
          >
            {c.name}
          </button>
          <button
            class="cell del"
            aria-label={t('tpl.deleteCustom', { name: c.name })}
            onclick={() => remove(c)}
            data-testid="tpl-custom-delete"
          >
            ×
          </button>
        </li>
      {/each}
    </ul>
  {:else}
    <div class="grid" data-testid="tpl-grid">
      {#each list as tpl (tpl.id)}
        <button
          class="cell"
          class:sel={shape?.tpl?.id === tpl.id}
          class:wide={tpl.group === 'shape'}
          onclick={() => pick(tpl)}
          data-testid={`tpl-${tpl.id.replace(':', '-')}`}
        >
          {label(tpl)}
        </button>
      {/each}
    </div>
  {/if}

  {#if shape?.kind === 'template' && frame}
    <p class="muted">{t('tpl.hint')}</p>
    <div class="grid2">
      <label class="field">
        <span>{t('tpl.width')}</span>
        <input
          type="number"
          min="2"
          step="1"
          value={Math.round(frame.width * 10) / 10}
          onchange={(e) => setWidth(Number(e.currentTarget.value))}
          data-testid="tpl-width"
        />
      </label>
      <label class="field">
        <span>{t('tpl.angle')}</span>
        <input
          type="number"
          step="5"
          value={Math.round(((frame.angle * 180) / Math.PI) * 10) / 10}
          onchange={(e) => setAngle(Number(e.currentTarget.value))}
          data-testid="tpl-angle"
        />
      </label>
    </div>
    {#if shape.tpl?.outline}
      <label class="check">
        <input
          type="checkbox"
          checked={!!shape.fill}
          onchange={(e) => setFill(e.currentTarget.checked)}
          data-testid="tpl-fill"
        />
        <span>{t('tpl.fill')}</span>
      </label>
    {/if}
    {#if tight.n > 0}
      <p class="warn" role="status" data-testid="tpl-tight">{t('tpl.tight', { n: tight.n, d: tight.d })}</p>
    {/if}
    <label class="field">
      <span>{t('tpl.assign')}</span>
      <select bind:value={mode} data-testid="tpl-assign">
        {#each ASSIGN_MODES as m (m)}
          <option value={m}>{t(`tpl.assign.${m}`)}</option>
        {/each}
      </select>
    </label>
    <label class="check">
      <input type="checkbox" bind:checked={avoid} data-testid="tpl-avoid" />
      <span>{t('tpl.avoidCross')}</span>
    </label>
  {:else if group !== 'custom'}
    <p class="muted">{t('tpl.pick')}</p>
  {/if}

  <div class="btns">
    <button class="btn" onclick={cancel} data-testid="tpl-cancel">{t('tpl.cancel')}</button>
    <button
      class="btn primary"
      disabled={!n || !shape || shape.kind !== 'template' || busy}
      onclick={apply}
      data-testid="tpl-apply"
    >
      {busy ? t('tpl.applying') : t('tpl.apply')}
    </button>
  </div>

  <h3>{t('tpl.save')}</h3>
  <div class="saverow">
    <input
      type="text"
      maxlength="40"
      aria-label={t('tpl.saveName')}
      placeholder={t('tpl.saveName')}
      bind:value={saveName}
      data-testid="tpl-save-name"
    />
    <button class="btn" disabled={n < 2} onclick={save} data-testid="tpl-save">{t('tpl.saveBtn')}</button>
  </div>
  {#if msg}<p class="muted" role="status" data-testid="tpl-msg">{msg}</p>{/if}
</div>

<style>
  .seg.five {
    grid-template-columns: repeat(5, 1fr);
  }
  .seg.five button {
    font-size: 0.78rem;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(52px, 1fr));
    gap: 6px;
  }
  .cell {
    min-height: 48px;
    min-width: 48px;
    border-radius: 12px;
    border: 2px solid var(--line);
    background: var(--bg);
    color: var(--text);
    font-weight: 700;
    padding: 0 6px;
  }
  .cell.wide {
    grid-column: span 2;
    font-weight: 600;
  }
  .cell.sel {
    border-color: var(--gold);
    color: var(--gold-text);
  }
  .warn {
    margin: 0;
    color: var(--danger-text);
  }
  .custom {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 6px;
  }
  .custom li {
    display: flex;
    gap: 6px;
  }
  .custom .wide {
    flex: 1;
    text-align: left;
    padding: 0 12px;
  }
  .saverow {
    display: grid;
    grid-template-columns: 1fr auto;
    gap: 8px;
  }
</style>
