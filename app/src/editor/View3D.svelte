<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { SvelteMap } from 'svelte/reactivity';
  import { t } from '../lib/settings.svelte';
  import { positionAt, setAt, type Timeline } from '../lib/animation';
  import { facingsInto } from '../lib/facing';
  import type { Facing, Project } from '../lib/model';
  import { performerTitle } from '../lib/sheets';
  import { LOOKAHEAD, Scene3D } from '../lib/view3d/scene3d';
  import type { CameraMode, Drive } from '../lib/view3d/cameraRig';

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

  // ---- camera controls (bottom right, collapsible) and the gesture hint -----------------------
  const CTL_KEY = 'compas.v3d.controls';
  const HINT_KEY = 'compas.v3d.hintSeen';
  const HINT_MS = 4000;
  const store = (k: string, v?: string) => {
    try {
      if (v === undefined) return localStorage.getItem(k);
      localStorage.setItem(k, v);
    } catch {
      /* private mode: the choice just is not remembered */
    }
    return null;
  };
  let ctlOpen = $state(store(CTL_KEY) !== 'closed');
  // the hint shows on the first open on this device, fades after a few seconds, and comes back with the ? button
  let hintOn = $state(store(HINT_KEY) === null);
  let hintFading = $state(false);
  let hintTimer: ReturnType<typeof setTimeout> | undefined;
  function showHint() {
    clearTimeout(hintTimer);
    hintOn = true;
    hintFading = false;
    store(HINT_KEY, '1');
    hintTimer = setTimeout(() => {
      hintFading = true;
      hintTimer = setTimeout(() => (hintOn = false), 700);
    }, HINT_MS);
  }
  function toggleCtl() {
    ctlOpen = !ctlOpen;
    store(CTL_KEY, ctlOpen ? 'open' : 'closed');
  }
  type Ctl = 'left' | 'right' | 'up' | 'down' | 'in' | 'out';
  const DRIVES: Record<Ctl, Drive> = {
    left: { yaw: -1, tilt: 0, zoom: 0 },
    right: { yaw: 1, tilt: 0, zoom: 0 },
    up: { yaw: 0, tilt: 1, zoom: 0 },
    down: { yaw: 0, tilt: -1, zoom: 0 },
    in: { yaw: 0, tilt: 0, zoom: 1 },
    out: { yaw: 0, tilt: 0, zoom: -1 },
  };
  const HOLD_AFTER = 320; // ms: a tap is one notch, holding keeps going
  let holdTimer: ReturnType<typeof setTimeout> | undefined;
  let held: string | undefined;
  const syncMode = () => {
    if (scene) mode = scene.mode;
  };
  function press(c: Ctl, source: string) {
    if (!scene || status !== 'ready' || held === source) return;
    release();
    held = source;
    scene.tap(DRIVES[c]);
    syncMode();
    holdTimer = setTimeout(() => {
      scene?.hold(DRIVES[c]);
      syncMode();
    }, HOLD_AFTER);
  }
  function release(source?: string) {
    if (source !== undefined && held !== source) return;
    clearTimeout(holdTimer);
    held = undefined;
    scene?.hold({ yaw: 0, tilt: 0, zoom: 0 });
  }
  function resetView() {
    release();
    scene?.resetView();
    syncMode();
  }
  const btnDown = (c: Ctl) => (e: PointerEvent) => {
    e.preventDefault();
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      /* gone already */
    }
    press(c, `btn-${c}`);
  };
  const btnUp = (c: Ctl) => () => release(`btn-${c}`);
  // a keyboard / assistive click on a focused button (no pointer): one notch
  const btnClick = (c: Ctl) => (e: MouseEvent) => {
    if (e.detail !== 0) return;
    press(c, `click-${c}`);
    release(`click-${c}`);
  };
  const KEYS: Record<string, Ctl> = {
    ArrowLeft: 'left',
    ArrowRight: 'right',
    ArrowUp: 'up',
    ArrowDown: 'down',
    '+': 'in',
    '=': 'in',
    '-': 'out',
    _: 'out',
  };
  const typingIn = (e: Event) =>
    !!(e.target as HTMLElement | null)?.closest?.('input, textarea, select, [contenteditable]');
  function onKeyDown(e: KeyboardEvent) {
    if (status !== 'ready' || e.ctrlKey || e.metaKey || e.altKey || typingIn(e)) return;
    const key = e.key === 'Add' ? '+' : e.key === 'Subtract' ? '-' : e.key;
    if (key === '0') {
      e.preventDefault();
      if (!e.repeat) resetView();
      return;
    }
    const c = KEYS[key];
    if (!c) return;
    e.preventDefault();
    if (!e.repeat) press(c, `key-${key}`);
  }
  function onKeyUp(e: KeyboardEvent) {
    release(`key-${e.key === 'Add' ? '+' : e.key === 'Subtract' ? '-' : e.key}`);
  }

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
  // which way everyone looks, recomputed when the set (or the project) changes
  let facings: Record<string, Facing> = {};
  let facingFor: Project | undefined;
  let facingSet = -1;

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
    if (hintOn) showHint();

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
      const si = setAt(tl, time).setIndex;
      if (facingFor !== pj || facingSet !== si) {
        facings = facingsInto(pj, si);
        facingFor = pj;
        facingSet = si;
      }
      const ahead = positionAt(pj, Math.min(tl.total, time + LOOKAHEAD), opts);
      if (sc.step(dt, time, pos, ahead, facings)) {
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
      press: (c: Ctl) => press(c, 'hook'),
      release: () => release(),
      reset: resetView,
      inspect: (id: string, d: number, th?: number, h?: number, ly?: number, solo?: boolean) => {
        mode = 'free';
        sc.inspect(id, d, th, h, ly, solo);
      },
      pose: (id: string) => sc.poseOf(id),
      labels: () => sc.labelNames(),
      reduced: sc.reducedMotion,
    };
    // measure once there is something drawn
    requestAnimationFrame(() => requestAnimationFrame(() => history.push({ event: 'open', ...snap(sc) })));

    return () => {
      alive = false;
      clearTimeout(hintTimer);
      clearTimeout(holdTimer);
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

<svelte:window onkeydown={onKeyDown} onkeyup={onKeyUp} onblur={() => release()} />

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
        {#each project.performers as p (p.id)}<option value={p.id}>{performerTitle(p)}</option>{/each}
      </select>
    </label>
  {/if}
  {#if status === 'ready' && hintOn}
    <p
      class="hint"
      class:fade={hintFading}
      class:lift={mode === 'foot'}
      role="status"
      data-testid="view3d-hint"
    >
      {t(finePointer ? 'view3d.hint.mouse' : 'view3d.hint')}
      {#if finePointer}<span>{t('view3d.hint.keys')}</span>{/if}
    </p>
  {/if}

  {#if status === 'ready'}
    <div class="ctl" class:open={ctlOpen} role="group" aria-label={t('view3d.ctl')} data-testid="view3d-ctl">
      {#if ctlOpen}
        {#each [{ c: 'in', k: 'zoomIn', d: 'M12 5v14M5 12h14' }, { c: 'up', k: 'up', d: 'M6 15l6-6 6 6' }, { c: 'out', k: 'zoomOut', d: 'M5 12h14' }, { c: 'left', k: 'left', d: 'M15 6l-6 6 6 6' }] as b (b.c)}
          <button
            class="cb {b.c}"
            aria-label={t(`view3d.ctl.${b.k}`)}
            title={t(`view3d.ctl.${b.k}`)}
            onpointerdown={btnDown(b.c as Ctl)}
            onpointerup={btnUp(b.c as Ctl)}
            onpointercancel={btnUp(b.c as Ctl)}
            onlostpointercapture={btnUp(b.c as Ctl)}
            onclick={btnClick(b.c as Ctl)}
            data-testid="ctl-{b.c}"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d={b.d} /></svg>
          </button>
        {/each}
        <button
          class="cb reset"
          aria-label={t('view3d.ctl.reset')}
          title={t('view3d.ctl.reset')}
          onclick={resetView}
          data-testid="ctl-reset"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12a7 7 0 1 0 2.2-5.1M5 4v4h4" /></svg>
        </button>
        {#each [{ c: 'right', k: 'right', d: 'M9 6l6 6-6 6' }, { c: 'down', k: 'down', d: 'M6 9l6 6 6-6' }] as b (b.c)}
          <button
            class="cb {b.c}"
            aria-label={t(`view3d.ctl.${b.k}`)}
            title={t(`view3d.ctl.${b.k}`)}
            onpointerdown={btnDown(b.c as Ctl)}
            onpointerup={btnUp(b.c as Ctl)}
            onpointercancel={btnUp(b.c as Ctl)}
            onlostpointercapture={btnUp(b.c as Ctl)}
            onclick={btnClick(b.c as Ctl)}
            data-testid="ctl-{b.c}"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d={b.d} /></svg>
          </button>
        {/each}
        <button
          class="cb help"
          aria-label={t('view3d.help')}
          title={t('view3d.help')}
          onclick={showHint}
          data-testid="ctl-help"
        >
          ?
        </button>
      {/if}
      <button
        class="cb toggle"
        aria-label={t(ctlOpen ? 'view3d.ctl.hide' : 'view3d.ctl.show')}
        title={t(ctlOpen ? 'view3d.ctl.hide' : 'view3d.ctl.show')}
        aria-expanded={ctlOpen}
        onclick={toggleCtl}
        data-testid="ctl-toggle"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          {#if ctlOpen}<path d="M6 6l12 12M18 6L6 18" />{:else}<path d="M4 8h16M4 12h16M4 16h16" />{/if}
        </svg>
      </button>
    </div>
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
    max-width: calc(100% - 172px);
  }
  .who select {
    min-height: 44px;
    border-radius: 10px;
    border: 1px solid var(--line);
    background: var(--bg);
    padding: 0 8px;
    max-width: 40vw;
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
    max-width: calc(100% - 172px);
    min-width: 0;
    transition: opacity 0.7s ease;
  }
  .hint span {
    display: block;
    margin-top: 2px;
    color: var(--muted);
  }
  .hint.lift {
    bottom: 76px;
  }
  .hint.fade {
    opacity: 0;
  }
  @media (prefers-reduced-motion: reduce) {
    .hint {
      transition: none;
    }
  }
  /* camera controls: a compact pad in the bottom right corner, out of the way of the band */
  .ctl {
    position: absolute;
    right: 8px;
    bottom: 8px;
    display: grid;
    grid-template-columns: repeat(3, 44px);
    grid-template-areas:
      'in up out'
      'left reset right'
      'help down toggle';
    gap: 4px;
    touch-action: none;
  }
  .ctl:not(.open) {
    grid-template-columns: 44px;
    grid-template-areas: 'toggle';
  }
  .cb {
    width: 44px;
    height: 44px;
    padding: 0;
    border-radius: 12px;
    border: 2px solid var(--line);
    background: var(--surface);
    color: var(--text);
    font-weight: 700;
    font-size: 1.1rem;
    display: grid;
    place-items: center;
    touch-action: none;
    user-select: none;
    -webkit-user-select: none;
  }
  .cb:active {
    border-color: var(--gold);
  }
  .cb svg {
    width: 22px;
    height: 22px;
    fill: none;
    stroke: currentColor;
    stroke-width: 2.4;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .cb.in {
    grid-area: in;
  }
  .cb.up {
    grid-area: up;
  }
  .cb.out {
    grid-area: out;
  }
  .cb.left {
    grid-area: left;
  }
  .cb.reset {
    grid-area: reset;
  }
  .cb.right {
    grid-area: right;
  }
  .cb.help {
    grid-area: help;
  }
  .cb.down {
    grid-area: down;
  }
  .cb.toggle {
    grid-area: toggle;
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
