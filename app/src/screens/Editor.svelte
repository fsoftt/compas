<script lang="ts">
  import { onMount } from 'svelte';
  import { getProject } from '../lib/storage';
  import { venueSize, type Project } from '../lib/model';
  import { t, settings } from '../lib/settings.svelte';
  import { go } from '../lib/router.svelte';
  import { attachPanZoom, fitView, type View } from '../lib/viewport';
  import { drawVenue } from '../lib/venueRenderer';

  let { id }: { id: string } = $props();

  let project = $state<Project | null>(null);
  let canvas = $state<HTMLCanvasElement>();
  let box = $state<HTMLDivElement>();
  let view: View = { scale: 1, ox: 0, oy: 0 };
  let size = { w: 0, h: 0 };
  let fitted = false;
  let raf = 0;

  // svelte-ignore state_referenced_locally
  getProject(id).then((p) => {
    if (p) project = p;
    else {
      // project deleted or bogus id: go back to the list without leaving a loop in history
      location.replace('#/');
    }
  });

  function css(name: string) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  }
  function draw() {
    raf = 0;
    if (!canvas || !project || !size.w) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    drawVenue(ctx, project.venue, view, size.w, size.h, devicePixelRatio, {
      bg: css('--bg'),
      surface: css('--surface-2'),
      line: css('--line'),
      accent: css('--gold'),
      text: css('--text'),
    });
  }
  const schedule = () => {
    if (!raf) raf = requestAnimationFrame(draw);
  };

  onMount(() => {
    if (!box || !canvas) return;
    const ro = new ResizeObserver(() => {
      const r = box!.getBoundingClientRect();
      size = { w: r.width, h: r.height };
      canvas!.width = Math.round(r.width * devicePixelRatio);
      canvas!.height = Math.round(r.height * devicePixelRatio);
      if (project && !fitted && r.width > 0) {
        fit();
        fitted = true;
      }
      schedule();
    });
    ro.observe(box);
    const limits = () => {
      const fv = project
        ? fitView(venueSize(project.venue).w, venueSize(project.venue).h, size.w, size.h)
        : { scale: 1 };
      return { min: fv.scale * 0.2, max: fv.scale * 60 };
    };
    const off = attachPanZoom(
      canvas,
      () => view,
      (v) => {
        view = v;
        schedule();
      },
      limits,
    );
    return () => {
      ro.disconnect();
      off();
      cancelAnimationFrame(raf);
    };
  });

  function fit() {
    if (!project) return;
    const s = venueSize(project.venue);
    view = fitView(s.w, s.h, size.w, size.h);
  }
  $effect(() => {
    // redraw when project loads or theme changes
    void project;
    void settings.theme;
    if (project && size.w && !fitted) {
      fit();
      fitted = true;
    }
    schedule();
  });
</script>

<section class="editor">
  <header>
    <button class="btn icon" aria-label={t('project.back')} onclick={() => go('#/')} data-testid="back">
      ←
    </button>
    <h1 data-testid="project-title">{project?.name ?? ''}</h1>
    <button
      class="btn"
      aria-label={t('editor.fit')}
      onclick={() => {
        fit();
        schedule();
      }}
    >
      ⤢
    </button>
  </header>
  <div class="canvas-box" bind:this={box}>
    <canvas bind:this={canvas} data-testid="venue-canvas"></canvas>
  </div>
  <footer>{t('editor.placeholder')} {t('editor.zoomHint')}</footer>
</section>

<style>
  .editor {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
  header {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 8px 12px;
    background: var(--surface);
    border-bottom: 1px solid var(--line);
  }
  h1 {
    flex: 1;
    font-size: 1.1rem;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .canvas-box {
    flex: 1;
    min-height: 0;
    position: relative;
  }
  canvas {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    touch-action: none;
    display: block;
  }
  footer {
    padding: 8px 16px;
    font-size: 0.8rem;
    color: var(--muted);
    background: var(--surface);
    border-top: 1px solid var(--line);
  }
</style>
