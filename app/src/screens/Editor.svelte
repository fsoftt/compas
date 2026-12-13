<script lang="ts">
  import { onMount } from 'svelte';
  import '../editor/editor.css';
  import PerformersSheet from '../editor/PerformersSheet.svelte';
  import TransformSheet from '../editor/TransformSheet.svelte';
  import ShapesSheet from '../editor/ShapesSheet.svelte';
  import ViewSheet from '../editor/ViewSheet.svelte';
  import SetsStrip from '../editor/SetsStrip.svelte';
  import { loadProject } from '../lib/recovery';
  import { venueSize } from '../lib/model';
  import { t, settings } from '../lib/settings.svelte';
  import { go } from '../lib/router.svelte';
  import {
    defaultRegion,
    fitRegion,
    fitView,
    rotFor,
    screenToWorld,
    shouldRotate,
    worldToScreen,
    type View,
  } from '../lib/viewport';
  import { drawVenue } from '../lib/venueRenderer';
  import { drawScene } from '../lib/sceneRenderer';
  import { EditorStore } from '../lib/editorState.svelte';
  import { Interaction, type Tool } from '../lib/interaction';
  import { shapeTargets, controlPoints, type ShapeState } from '../lib/shapeTool';
  import { formatReadout, readout } from '../lib/coords';
  import { bounds } from '../lib/geometry';

  let { id }: { id: string } = $props();

  type Sheet = 'performers' | 'transform' | 'shapes' | 'view' | null;

  let store = $state<EditorStore>();
  let canvas = $state<HTMLCanvasElement>();
  let box = $state<HTMLDivElement>();
  let tool = $state<Tool>(matchMedia('(pointer: coarse)').matches ? 'pan' : 'select');
  let sheet = $state<Sheet>(null);
  let shape = $state<ShapeState | null>(null);
  let view: View = { scale: 1, ox: 0, oy: 0, rot: 0 };
  let size = { w: 0, h: 0 };
  let fitted = false;
  let raf = 0;
  let inter: Interaction | undefined;

  // svelte-ignore state_referenced_locally
  loadProject(id).then((p) => {
    if (p) store = new EditorStore(p);
    else location.replace('#/'); // deleted or bogus id: leave without a history loop
  });

  const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

  function draw() {
    raf = 0;
    if (!canvas || !store || !size.w) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const p = store.project;
    const pal = {
      bg: css('--bg'),
      surface: css('--surface-2'),
      line: css('--line'),
      accent: css('--gold'),
      text: css('--text'),
    };
    drawVenue(ctx, p.venue, view, size.w, size.h, devicePixelRatio, pal, p.settings.showGrid);
    const override = inter?.override ?? null;
    const sel = new Set(store.selection);
    let selBox = null;
    if (store.selection.length > 1) {
      const pos = store.positions();
      selBox = bounds(store.selection.filter((i) => pos[i]).map((i) => override?.[i] ?? pos[i]));
    }
    let shapeInput = null;
    if (shape && sheet === 'shapes') {
      const { w, h } = venueSize(p.venue);
      shapeInput = {
        points: shapeTargets(shape, store.selection.length, p.settings.snap, w, h),
        controls: controlPoints(shape),
      };
    }
    drawScene(ctx, view, devicePixelRatio, pal, {
      performers: p.performers,
      set: store.set,
      prevSet: store.prevSet,
      selection: sel,
      override,
      showGhost: p.settings.showGhost,
      showPaths: p.settings.showPaths,
      selBox,
      marquee: inter?.marquee ?? null,
      shape: shapeInput,
    });
  }
  const schedule = () => {
    if (!raf) raf = requestAnimationFrame(draw);
  };

  function limits() {
    if (!store) return { min: 0.1, max: 100 };
    const { w, h } = venueSize(store.project.venue);
    const fv = fitView(w, h, size.w, size.h, 24, view.rot);
    return { min: fv.scale * 0.2, max: Math.max(fv.scale * 60, 40) };
  }

  function currentRot() {
    return rotFor(shouldRotate(settings.rotateView, store!.project.venue, size.w, size.h));
  }
  function fit() {
    if (!store || !size.w) return;
    view = fitRegion(defaultRegion(store.project.venue), size.w, size.h, currentRot());
    schedule();
  }

  // Test / debug hook: world <-> page coordinates and a state snapshot. Harmless in production.
  function exposeHook() {
    (window as unknown as { __compas: unknown }).__compas = {
      worldToPage(x: number, y: number) {
        const r = canvas!.getBoundingClientRect();
        const s = worldToScreen(view, x, y);
        return { x: r.left + s.x, y: r.top + s.y };
      },
      pageToWorld(x: number, y: number) {
        const r = canvas!.getBoundingClientRect();
        return screenToWorld(view, x - r.left, y - r.top);
      },
      view: () => ({ ...view }),
      shape: () => (shape ? $state.snapshot(shape) : null),
      select: (ids: string[]) => store!.select(ids),
      state: () => {
        const s = store!;
        return {
          rev: s.rev,
          performers: $state.snapshot(s.project.performers),
          sets: $state.snapshot(s.project.sets),
          selection: [...s.selection],
          curSet: s.curSet,
          positions: $state.snapshot(s.positions()),
          save: s.save,
          rotated: Math.abs(view.rot) > 0.1,
          size: { ...size },
        };
      },
    };
  }

  onMount(() => {
    if (!box || !canvas) return;
    const ro = new ResizeObserver(() => {
      const r = box!.getBoundingClientRect();
      const dpr = devicePixelRatio;
      const was = size;
      size = { w: r.width, h: r.height };
      canvas!.width = Math.round(r.width * dpr);
      canvas!.height = Math.round(r.height * dpr);
      if (store && r.width > 0) {
        const orientationChanged = was.w > was.h !== r.width > r.height;
        if (!fitted || (orientationChanged && settings.rotateView === 'auto')) {
          fit();
          fitted = true;
        }
      }
      schedule();
    });
    ro.observe(box);
    exposeHook();

    const onKey = (e: KeyboardEvent) => {
      const tgt = e.target as HTMLElement;
      const typing = tgt.closest('input, textarea, select, [contenteditable]') !== null;
      if (e.code === 'Space' && !typing && inter) {
        inter.spaceDown = e.type === 'keydown';
        if (e.type === 'keydown') e.preventDefault();
        return;
      }
      if (e.type === 'keydown' && e.key === 'Escape' && store) {
        // first Escape closes an open sheet (and hands focus back to its button), then it clears the selection
        if (sheet) {
          const opener = document.querySelector<HTMLElement>(`[data-testid="open-${sheet}"]`);
          sheet = null;
          shape = null;
          opener?.focus();
        } else if (!typing) store.select([]);
        return;
      }
      if (e.type !== 'keydown' || typing || !store) return;
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (mod && k === 'z') {
        e.preventDefault();
        if (e.shiftKey) store.redo();
        else store.undo();
      } else if (mod && k === 'y') {
        e.preventDefault();
        store.redo();
      } else if (mod && k === 'a') {
        e.preventDefault();
        store.selectAll();
      } else if ((k === 'delete' || k === 'backspace') && store.selection.length) {
        e.preventDefault();
        store.removeSelected();
      } else if (k.startsWith('arrow') && store.selection.length && inter) {
        e.preventDefault();
        const amount = (store.project.settings.snap === 'half' ? 0.5 : 1) * (e.shiftKey ? 4 : 1);
        const dir =
          k === 'arrowleft' ? [-1, 0] : k === 'arrowright' ? [1, 0] : k === 'arrowup' ? [0, -1] : [0, 1];
        const d = inter.screenDir(dir[0], dir[1]);
        store.nudge(d.x * amount, d.y * amount);
      }
    };
    const onHide = () => store?.flushNow();
    const onVis = () => {
      if (document.visibilityState === 'hidden') onHide();
    };
    addEventListener('keydown', onKey);
    addEventListener('keyup', onKey);
    addEventListener('pagehide', onHide);
    document.addEventListener('visibilitychange', onVis);

    return () => {
      removeEventListener('keydown', onKey);
      removeEventListener('keyup', onKey);
      removeEventListener('pagehide', onHide);
      document.removeEventListener('visibilitychange', onVis);
      ro.disconnect();
      offInter?.();
      cancelAnimationFrame(raf);
      void store?.flush();
      delete (window as unknown as { __compas?: unknown }).__compas;
    };
  });

  let offInter: (() => void) | undefined;
  // create the interaction once the canvas and the project exist
  $effect(() => {
    if (!canvas || !store || inter) return;
    const s = store;
    inter = new Interaction({
      el: canvas,
      store: s,
      getView: () => view,
      setView: (v) => {
        view = v;
        schedule();
      },
      limits,
      tool: () => tool,
      getShape: () => (sheet === 'shapes' ? shape : null),
      setShape: (sh) => {
        shape = sh;
        schedule();
      },
      invalidate: schedule,
    });
    offInter = inter.attach();
    if (size.w && !fitted) {
      fit();
      fitted = true;
    }
    schedule();
  });

  // redraw when anything visible changes
  $effect(() => {
    void settings.theme;
    if (store) {
      void store.rev;
      void store.selection.length;
      void store.curSet;
      void store.selection.join(',');
    }
    void shape;
    void sheet;
    schedule();
  });
  // re-fit when the rotation preference changes
  $effect(() => {
    void settings.rotateView;
    if (store && size.w) fit();
  });
  $effect(() => {
    if (sheet !== 'shapes') shape = null;
  });

  const single = $derived(
    store && store.selection.length === 1 ? store.positions()[store.selection[0]] : undefined,
  );
  const coord = $derived(
    store && single ? formatReadout(readout(store.project.venue, single.x, single.y), t) : null,
  );
  const toggleSheet = (s: Exclude<Sheet, null>) => (sheet = sheet === s ? null : s);
</script>

<section class="editor editor-root">
  <header>
    <button class="btn icon" aria-label={t('project.back')} onclick={() => go('#/')} data-testid="back">
      ←
    </button>
    <h1 data-testid="project-title">{store?.project.name ?? ''}</h1>
    {#if store}
      <span class="save" data-state={store.save} data-testid="save-state" role="status">
        {t(`editor.save.${store.save}`)}
      </span>
      <button
        class="btn icon"
        aria-label={t('editor.undo')}
        title="Ctrl+Z"
        disabled={!store.canUndo}
        onclick={() => store!.undo()}
        data-testid="undo"
      >
        ↶
      </button>
      <button
        class="btn icon"
        aria-label={t('editor.redo')}
        title="Ctrl+Shift+Z"
        disabled={!store.canRedo}
        onclick={() => store!.redo()}
        data-testid="redo"
      >
        ↷
      </button>
    {/if}
    <button class="btn icon" aria-label={t('editor.fit')} onclick={fit} data-testid="fit">⤢</button>
  </header>

  <div class="canvas-box" bind:this={box}>
    <canvas bind:this={canvas} data-testid="venue-canvas"></canvas>

    {#if store}
      <div class="info" data-testid="info">
        {#if coord}
          <div data-testid="coords">{coord[0]}</div>
          <div>{coord[1]}</div>
        {:else if store.selection.length > 1}
          <div>{t('editor.selected', { n: store.selection.length })}</div>
        {:else}
          <div>
            {store.project.performers.length === 0
              ? t('editor.emptyHint')
              : t('editor.performers', { n: store.project.performers.length })}
          </div>
        {/if}
      </div>
    {/if}

    {#if store && sheet}
      <aside class="sheet card" data-testid="sheet" aria-label={t(`sheet.${sheet}`)}>
        <button
          class="close"
          aria-label={t('common.close')}
          onclick={() => (sheet = null)}
          data-testid="sheet-close"
        >
          ×
        </button>
        {#if sheet === 'performers'}
          <PerformersSheet {store} />
        {:else if sheet === 'transform'}
          <TransformSheet {store} />
        {:else if sheet === 'shapes'}
          <ShapesSheet
            {store}
            bind:shape
            getView={() => view}
            canvasSize={() => size}
            onclose={() => (sheet = null)}
          />
        {:else if sheet === 'view'}
          <ViewSheet {store} onfit={fit} />
        {/if}
      </aside>
    {/if}
  </div>

  <div class="tools" role="toolbar" aria-label={t('editor.tools')}>
    <button
      class="tbtn"
      class:sel={tool === 'pan'}
      aria-pressed={tool === 'pan'}
      onclick={() => (tool = 'pan')}
      data-testid="tool-pan"
    >
      ✥<small>{t('tool.pan')}</small>
    </button>
    <button
      class="tbtn"
      class:sel={tool === 'select'}
      aria-pressed={tool === 'select'}
      onclick={() => (tool = 'select')}
      data-testid="tool-select"
    >
      ⬚<small>{t('tool.select')}</small>
    </button>
    <button
      class="tbtn"
      class:sel={sheet === 'performers'}
      onclick={() => toggleSheet('performers')}
      data-testid="open-performers"
    >
      ●<small>{t('tool.performers')}</small>
    </button>
    <button
      class="tbtn"
      class:sel={sheet === 'transform'}
      onclick={() => toggleSheet('transform')}
      data-testid="open-transform"
    >
      ⟳<small>{t('tool.transform')}</small>
    </button>
    <button
      class="tbtn"
      class:sel={sheet === 'shapes'}
      onclick={() => toggleSheet('shapes')}
      data-testid="open-shapes"
    >
      ◠<small>{t('tool.shapes')}</small>
    </button>
    <button
      class="tbtn"
      class:sel={sheet === 'view'}
      onclick={() => toggleSheet('view')}
      data-testid="open-view"
    >
      ☰<small>{t('tool.view')}</small>
    </button>
  </div>

  <div class="setsarea">
    {#if store}<SetsStrip {store} />{/if}
  </div>
</section>

<style>
  .editor {
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: auto minmax(0, 1fr) auto auto;
    grid-template-areas: 'head' 'canvas' 'tools' 'sets';
  }
  header {
    grid-area: head;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 10px;
    background: var(--surface);
    border-bottom: 1px solid var(--line);
  }
  h1 {
    flex: 1;
    font-size: 1.05rem;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  header .btn.icon {
    min-height: 44px;
    width: 44px;
  }
  .save {
    font-size: 0.8rem;
    color: var(--muted);
    white-space: nowrap;
  }
  .save[data-state='error'] {
    color: var(--danger-text);
  }
  .canvas-box {
    grid-area: canvas;
    position: relative;
    min-height: 0;
    overflow: hidden;
  }
  canvas {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    touch-action: none;
    display: block;
  }
  .info {
    position: absolute;
    left: 8px;
    top: 8px;
    max-width: calc(100% - 16px);
    padding: 6px 10px;
    border-radius: 10px;
    background: var(--surface);
    border: 1px solid var(--line);
    color: var(--text);
    font-size: 0.85rem;
    pointer-events: none;
  }
  .sheet {
    position: absolute;
    left: 8px;
    right: 8px;
    bottom: 8px;
    max-height: 52%;
    overflow: auto;
    padding: 14px;
    z-index: 5;
    box-shadow: 0 8px 28px rgba(0, 0, 0, 0.45);
  }
  .sheet .close {
    position: absolute;
    top: 6px;
    right: 6px;
    width: 44px;
    height: 44px;
    border-radius: 50%;
    border: 0;
    background: transparent;
    font-size: 1.6rem;
    line-height: 1;
  }
  .tools {
    grid-area: tools;
    min-width: 0;
    display: flex;
    justify-content: space-around;
    gap: 2px;
    padding: 4px 6px;
    background: var(--surface);
    border-top: 1px solid var(--line);
    overflow: auto;
  }
  .setsarea {
    grid-area: sets;
    min-width: 0;
  }
  @media (min-width: 900px) {
    .editor {
      grid-template-columns: 76px minmax(0, 1fr) 230px;
      grid-template-rows: auto minmax(0, 1fr);
      grid-template-areas: 'head head head' 'tools canvas sets';
    }
    .tools {
      flex-direction: column;
      justify-content: flex-start;
      gap: 6px;
      padding: 8px 6px;
      border-top: 0;
      border-right: 1px solid var(--line);
    }
    .setsarea {
      display: flex;
      min-height: 0;
    }
    .setsarea :global(.sets) {
      flex: 1;
    }
    .sheet {
      right: auto;
      width: 340px;
      top: 8px;
      max-height: none;
    }
    .info {
      left: auto;
      right: 8px;
    }
  }
</style>
