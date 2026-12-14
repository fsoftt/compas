<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { SvelteMap } from 'svelte/reactivity';
  import { t } from '../lib/settings.svelte';
  import { positionAt, type Timeline } from '../lib/animation';
  import type { Project } from '../lib/model';
  import { LOOKAHEAD, Scene3D } from '../lib/view3d/scene3d';
  import type { CameraMode } from '../lib/view3d/cameraRig';

  let {
    project,
    tl,
    time,
    playing = false,
    highlight,
    onclose,
  }: {
    /** Plain (non reactive) project; pass a fresh object when it changes. */
    project: Project;
    tl: Timeline;
    /** Playback clock in counts. */
    time: number;
    playing?: boolean;
    /** Performer to mark (and to follow in "a pie" by default). */
    highlight?: string;
    onclose: () => void;
  } = $props();

  type Status = 'loading' | 'ready' | 'nowebgl' | 'lost';
  const MODES: CameraMode[] = ['stand', 'drone', 'foot', 'free'];

  let canvas = $state<HTMLCanvasElement>();
  let box = $state<HTMLDivElement>();
  let status = $state<Status>('loading');
  let mode = $state<CameraMode>('stand');
  // svelte-ignore state_referenced_locally
  let who = $state(highlight ?? project.performers[0]?.id ?? '');
  let scene: Scene3D | undefined;
  let ready = $state(false);
  let labels = $state(false);

  // a mouse (fine pointer) gets the mouse wording, touch screens the finger wording
  const finePointer = matchMedia('(pointer: fine)').matches;
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ---- test / debug hook -----------------------------------------------------------------
  interface Snap {
    event: 'open' | 'close';
    geometries: number;
    textures: number;
  }
  const history: Snap[] = ((window as unknown as { __view3dHistory?: Snap[] }).__view3dHistory ??= []);
  let fps = 0;
  let fpsFrames = 0;
  let fpsAt = 0;
  let slowFor = 0;

  function setMode(m: CameraMode) {
    mode = m;
    scene?.setMode(m);
  }

  onMount(() => {
    if (!canvas || !box) return;
    const cv = canvas;
    let raf = 0;
    let last = performance.now();
    let alive = true;
    try {
      scene = new Scene3D({
        canvas: cv,
        project,
        reducedMotion: reduced(),
        lowPower: matchMedia('(pointer: coarse)').matches || (navigator.hardwareConcurrency ?? 8) <= 4,
        env: (window as unknown as { __view3dEnv?: boolean }).__view3dEnv,
      });
    } catch {
      status = 'nowebgl';
      return;
    }
    const sc = scene;
    const fit = () => {
      const r = box!.getBoundingClientRect();
      sc.resize(r.width, r.height, devicePixelRatio);
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(box);
    status = 'ready';
    ready = true;

    const lost = (e: Event) => {
      e.preventDefault();
      status = 'lost';
    };
    const restored = () => {
      status = 'ready';
      sc.resize(box!.clientWidth, box!.clientHeight, devicePixelRatio);
    };
    cv.addEventListener('webglcontextlost', lost);
    cv.addEventListener('webglcontextrestored', restored);

    const tick = (now: number) => {
      if (!alive) return;
      raf = requestAnimationFrame(tick);
      const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
      last = now;
      if (status !== 'ready') return;
      const pj = project;
      const opts = { tl, easing: pj.settings.easing };
      const pos = positionAt(pj, time, opts);
      const ahead = positionAt(pj, Math.min(tl.total, time + LOOKAHEAD), opts);
      if (sc.step(dt, time, pos, ahead)) {
        sc.render();
        fpsFrames++;
      }
      if (!fpsAt) fpsAt = now;
      if (now - fpsAt >= 500) {
        fps = (fpsFrames * 1000) / (now - fpsAt);
        // a slow GPU while playing: drop the render resolution a notch, at most every 2 s
        if (playing && fps < 36) slowFor += now - fpsAt;
        else slowFor = 0;
        if (slowFor > 2000 && sc.lowerQuality()) slowFor = 0;
        fpsFrames = 0;
        fpsAt = now;
      }
    };
    raf = requestAnimationFrame(tick);

    // ---- pointer: one finger / left button rotates, two fingers pinch and pan, wheel zooms ----
    const pts = new SvelteMap<number, { x: number; y: number }>();
    let moved = 0;
    let pinchD = 0;
    let centre = { x: 0, y: 0 };
    const measure = () => {
      const [a, b] = [...pts.values()];
      return { d: Math.hypot(a.x - b.x, a.y - b.y), c: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
    };
    const down = (e: PointerEvent) => {
      // a new first finger starts a new gesture: a pointer whose up/cancel never arrived (palm, system
      // gesture, lost capture) must not leave us stuck in two-finger pinch/pan with a single finger down
      if (e.isPrimary) pts.clear();
      try {
        cv.setPointerCapture(e.pointerId);
      } catch {
        /* the pointer is gone already; still track it */
      }
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      moved = 0;
      if (pts.size === 2) {
        const m = measure();
        pinchD = m.d;
        centre = m.c;
      }
    };
    const move = (e: PointerEvent) => {
      const p = pts.get(e.pointerId);
      if (!p) return;
      const dx = e.clientX - p.x;
      const dy = e.clientY - p.y;
      p.x = e.clientX;
      p.y = e.clientY;
      moved += Math.abs(dx) + Math.abs(dy);
      // a drag takes the camera into "libre" from wherever it is
      if (moved > 6 && mode !== 'free') setMode('free');
      if (pts.size >= 2) {
        const m = measure();
        if (pinchD > 0) sc.zoom(m.d / pinchD);
        sc.pan(m.c.x - centre.x, m.c.y - centre.y);
        pinchD = m.d;
        centre = m.c;
      } else if (e.pointerType === 'mouse' && (e.buttons & 2 || e.shiftKey)) sc.pan(dx, dy);
      else sc.rotate(dx, dy);
    };
    const up = (e: PointerEvent) => {
      pts.delete(e.pointerId);
      if (pts.size === 1) {
        pinchD = 0;
      }
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      if (mode !== 'free') setMode('free');
      sc.zoom(Math.exp(-e.deltaY * 0.0015));
    };
    const menu = (e: Event) => e.preventDefault();
    cv.addEventListener('pointerdown', down);
    cv.addEventListener('pointermove', move);
    cv.addEventListener('pointerup', up);
    cv.addEventListener('pointercancel', up);
    cv.addEventListener('lostpointercapture', up);
    cv.addEventListener('wheel', wheel, { passive: false });
    cv.addEventListener('contextmenu', menu);

    const w = window as unknown as { __view3d?: unknown };
    w.__view3d = {
      mode: () => mode,
      camera: () => sc.cameraInfo(),
      stats: () => sc.stats(),
      lod: () => sc.lodCounts(),
      fps: () => fps,
      frames: () => sc.frames,
      pixelRatio: () => sc.pixelRatio,
      setMode,
      inspect: (id: string, d: number, th?: number, h?: number, ly?: number, solo?: boolean) => {
        mode = 'free';
        sc.inspect(id, d, th, h, ly, solo);
      },
      pose: (id: string) => sc.poseOf(id),
      reduced: sc.reducedMotion,
    };
    // measure once there is something drawn
    requestAnimationFrame(() => requestAnimationFrame(() => history.push({ event: 'open', ...snap(sc) })));

    return () => {
      alive = false;
      cancelAnimationFrame(raf);
      ro.disconnect();
      cv.removeEventListener('webglcontextlost', lost);
      cv.removeEventListener('webglcontextrestored', restored);
      cv.removeEventListener('pointerdown', down);
      cv.removeEventListener('pointermove', move);
      cv.removeEventListener('pointerup', up);
      cv.removeEventListener('pointercancel', up);
      cv.removeEventListener('lostpointercapture', up);
      cv.removeEventListener('wheel', wheel);
      cv.removeEventListener('contextmenu', menu);
      sc.dispose();
      history.push({ event: 'close', ...snap(sc) });
      scene = undefined;
      ready = false;
      delete w.__view3d;
    };
  });

  function snap(sc: Scene3D) {
    const s = sc.stats();
    return { geometries: s.geometries, textures: s.textures };
  }

  // keep the figures, the marker and the follow target in step with the editor
  $effect(() => {
    if (!ready) return;
    const list = project.performers;
    untrack(() => scene?.setPerformers(list));
  });
  $effect(() => {
    if (!ready) return;
    const h = highlight;
    untrack(() => {
      scene?.setHighlight(h);
      if (h) who = h;
    });
  });
  $effect(() => {
    if (!ready) return;
    const id = who;
    const exists = project.performers.some((p) => p.id === id);
    untrack(() => scene?.setFollow(exists ? id : project.performers[0]?.id));
  });
</script>

<div class="v3d" bind:this={box} data-testid="view3d">
  <canvas bind:this={canvas} aria-label={t('view3d.canvas')} data-testid="view3d-canvas"></canvas>

  {#if status === 'nowebgl' || status === 'lost'}
    <div class="msg card" role="alert" data-testid="view3d-nowebgl">
      <p>{status === 'lost' ? t('view3d.lost') : t('view3d.noWebgl')}</p>
    </div>
  {:else if status === 'loading'}
    <div class="msg card" role="status">{t('view3d.loading')}</div>
  {/if}

  <div class="bar">
    <div class="chips" role="group" aria-label={t('view3d.cameras')}>
      {#each MODES as m (m)}
        <button
          class="chip"
          class:sel={mode === m}
          aria-pressed={mode === m}
          disabled={status !== 'ready' || (m === 'foot' && project.performers.length === 0)}
          onclick={() => setMode(m)}
          data-testid="cam-{m}"
        >
          {t(`view3d.${m}`)}
        </button>
      {/each}
      <button
        class="chip"
        class:sel={labels}
        aria-pressed={labels}
        disabled={status !== 'ready' || project.performers.length === 0}
        onclick={() => {
          labels = !labels;
          scene?.setLabels(labels);
        }}
        data-testid="view3d-labels"
      >
        {t('view3d.labels')}
      </button>
    </div>
    <button class="chip close" aria-label={t('view3d.close')} onclick={onclose} data-testid="view3d-close">
      ×
    </button>
  </div>

  {#if mode === 'foot' && status === 'ready' && project.performers.length}
    <label class="who card">
      <span>{t('view3d.who')}</span>
      <select bind:value={who} data-testid="view3d-who">
        {#each project.performers as p (p.id)}<option value={p.id}>{p.label}</option>{/each}
      </select>
    </label>
  {/if}
  {#if status === 'ready' && mode === 'free'}
    <p class="hint" data-testid="view3d-hint">{t(finePointer ? 'view3d.hint.mouse' : 'view3d.hint')}</p>
  {/if}
</div>

<style>
  .v3d {
    position: absolute;
    inset: 0;
    z-index: 4;
    background: #0e0d18;
    overflow: hidden;
  }
  canvas {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    display: block;
    touch-action: none;
    cursor: grab;
  }
  .bar {
    position: absolute;
    top: 8px;
    left: 8px;
    right: 8px;
    display: flex;
    gap: 8px;
    justify-content: space-between;
    align-items: flex-start;
    pointer-events: none;
  }
  .chips {
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
  }
  .chip {
    pointer-events: auto;
    min-height: 44px;
    min-width: 44px;
    padding: 0 14px;
    border-radius: 999px;
    border: 2px solid var(--line);
    background: var(--surface);
    color: var(--text);
    font-weight: 600;
  }
  .chip.sel {
    border-color: var(--gold);
    background: var(--gold);
    color: var(--on-gold);
  }
  .chip:disabled {
    opacity: 0.5;
  }
  .close {
    font-size: 1.6rem;
    line-height: 1;
    padding: 0;
    width: 44px;
  }
  .who {
    position: absolute;
    left: 8px;
    bottom: 8px;
    padding: 8px 10px;
    display: flex;
    gap: 8px;
    align-items: center;
    max-width: calc(100% - 16px);
  }
  .who select {
    min-height: 44px;
    border-radius: 10px;
    border: 1px solid var(--line);
    background: var(--bg);
    padding: 0 8px;
    max-width: 50vw;
  }
  .hint {
    position: absolute;
    left: 8px;
    bottom: 8px;
    margin: 0;
    padding: 6px 10px;
    border-radius: 10px;
    background: var(--surface);
    color: var(--text);
    font-size: 0.85rem;
    pointer-events: none;
  }
  .msg {
    position: absolute;
    left: 50%;
    top: 50%;
    transform: translate(-50%, -50%);
    padding: 18px 20px;
    max-width: min(420px, 86%);
    text-align: center;
  }
</style>
