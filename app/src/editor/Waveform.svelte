<script lang="ts">
  import { onMount } from 'svelte';
  import type { EditorStore } from '../lib/editorState.svelte';
  import { peakColumns, type Peaks } from '../lib/peaks';
  import { t } from '../lib/settings.svelte';

  let {
    store,
    peaks,
    height = 96,
    zoomButtons = true,
  }: { store: EditorStore; peaks: Peaks; height?: number; zoomButtons?: boolean } = $props();

  let canvas = $state<HTMLCanvasElement>();
  let box = $state<HTMLDivElement>();
  let width = $state(0);
  /** Horizontal zoom (css px per second) and the time at the left edge. */
  let pps = $state(0);
  let t0 = $state(0);
  let drawn = 0;
  let raf = 0;
  const MAX_PPS = 1200;

  const duration = $derived(peaks.duration);
  const minPps = $derived(width > 0 ? Math.max(1, width / Math.max(1, duration)) : 1);
  const tempo = $derived(store.tempo);
  const gain = $derived.by(() => {
    const top = peaks.levels[peaks.levels.length - 1].data;
    let m = 0;
    for (let i = 0; i < top.length; i++) m = Math.max(m, Math.abs(top[i]));
    return 1 / Math.max(0.05, m);
  });

  const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const xOf = (sec: number) => (sec - t0) * pps;
  const secOf = (x: number) => t0 + x / pps;

  function clampView() {
    if (!(pps > 0)) return;
    pps = Math.min(MAX_PPS, Math.max(minPps, pps));
    t0 = clampT0(t0);
  }
  function clampT0(v: number) {
    const span = width / pps;
    return Math.min(Math.max(duration - span, 0) + span * 0.25, Math.max(-16 / pps, v));
  }
  function fit() {
    pps = minPps;
    t0 = -16 / pps;
    clampView();
  }
  function zoomAt(factor: number, x: number) {
    const anchor = secOf(x);
    pps = Math.min(MAX_PPS, Math.max(minPps, pps * factor));
    t0 = anchor - x / pps;
    clampView();
  }

  /** Text on a small backing plate, so it reads over the waveform and the grid. Returns its width. */
  function tag(
    text: string,
    x: number,
    y: number,
    color: string,
    baseline: 'top' | 'bottom' | 'middle',
  ): number {
    const ctx = canvas!.getContext('2d')!;
    ctx.textBaseline = baseline;
    const tw = Math.ceil(ctx.measureText(text).width);
    ctx.globalAlpha = 0.78;
    ctx.fillStyle = css('--bg');
    ctx.fillRect(x - 2, y - 1, tw + 4, 14);
    ctx.globalAlpha = 1;
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
    return tw + 4;
  }

  function draw() {
    raf = 0;
    const c = canvas;
    if (!c || !width || !pps) return;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    const dpr = devicePixelRatio;
    const w = width;
    const h = height;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = css('--bg');
    ctx.fillRect(0, 0, w, h);
    const mid = h / 2;

    // waveform
    const cols = peakColumns(peaks, t0, 1 / pps, Math.ceil(w));
    ctx.fillStyle = css('--muted');
    let loud = 0;
    for (let x = 0; x < w; x++) {
      const lo = cols[x * 2];
      const hi = cols[x * 2 + 1];
      if (hi === 0 && lo === 0) continue;
      const a = Math.min(1, hi * gain);
      const b = Math.max(-1, lo * gain);
      if (hi - lo > 0.02) loud++;
      const y1 = mid - a * mid * 0.92;
      ctx.fillRect(x, y1, 1, Math.max(1, (a - b) * mid * 0.92));
    }
    drawn = loud;

    // measure grid with numbers
    const b0 = Math.max(0, Math.floor(tempo.secToBeat(t0)));
    const b1 = Math.ceil(tempo.secToBeat(t0 + w / pps)) + 1;
    const beatPx = pps * tempo.beatDuration(b0);
    const line = css('--line');
    ctx.font = '600 11px system-ui, sans-serif';
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    const accent = css('--gold');
    // label every `step` measures so numbers never touch
    const measurePx = beatPx * (tempo.segments[tempo.segmentAtBeat(b0)]?.beatsPerMeasure ?? 4);
    let step = 1;
    while (measurePx * step < 36 && step < 1024) step *= 2;
    if (b1 - b0 < 4000) {
      for (let b = b0; b < b1; b++) {
        const p = tempo.position(b);
        const x = Math.round(xOf(tempo.beatToSec(b))) + 0.5;
        if (x < -1 || x > w + 1) continue;
        if (p.beat === 1) {
          ctx.strokeStyle = line;
          ctx.globalAlpha = 1;
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(x, 0);
          ctx.lineTo(x, h);
          ctx.stroke();
          if ((p.measure - 1) % step === 0) tag(String(p.measure), x + 3, 1, css('--text'), 'top');
        } else if (beatPx >= 7) {
          ctx.strokeStyle = line;
          ctx.globalAlpha = 0.45;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(x, h * 0.55);
          ctx.lineTo(x, h);
          ctx.stroke();
          ctx.globalAlpha = 1;
        }
      }
    }
    ctx.globalAlpha = 1;

    // tempo / meter changes (a label that would run into the previous one is left out)
    let labelEnd = -Infinity;
    for (const seg of tempo.segments.slice(1)) {
      const x = Math.round(xOf(tempo.beatToSec(tempo.beatsAtMeasure(seg.startMeasure)))) + 0.5;
      if (x < -60 || x > w) continue;
      ctx.strokeStyle = accent;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
      if (x + 3 > labelEnd + 4)
        labelEnd =
          x +
          3 +
          tag(
            `♩${seg.bpm} ${seg.beatsPerMeasure}/${seg.beatUnit ?? 4}`,
            x + 3,
            h - 12,
            css('--gold-text'),
            'top',
          );
    }

    // sets
    ctx.fillStyle = css('--text');
    store.project.sets.forEach((s, i) => {
      const x = xOf(tempo.countToSec(store.tl.arrive[i]));
      if (x < -4 || x > w + 4) return;
      ctx.fillStyle = i === store.curSet ? accent : css('--text');
      ctx.beginPath();
      ctx.moveTo(x - 5, h);
      ctx.lineTo(x + 5, h);
      ctx.lineTo(x, h - 9);
      ctx.closePath();
      ctx.fill();
    });

    // measure 1 marker (draggable)
    const mx = xOf(tempo.beatToSec(0));
    ctx.strokeStyle = accent;
    ctx.fillStyle = accent;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(mx, 14);
    ctx.lineTo(mx, h);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(mx, 14, 11, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#000';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('1', mx, 14.5);
    ctx.textAlign = 'left';

    // playhead
    const px = xOf(tempo.countToSec(store.time));
    ctx.strokeStyle = css('--text');
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(px, 0);
    ctx.lineTo(px, h);
    ctx.stroke();
  }
  const schedule = () => {
    if (!raf) raf = requestAnimationFrame(draw);
  };

  // follow the playhead while playing
  $effect(() => {
    if (!store.playing || !pps || !width) return;
    const x = xOf(tempo.countToSec(store.time));
    if (x < width * 0.05 || x > width * 0.9) {
      // near the start of the song the view cannot scroll further: assigning the same clamped value
      // again would re-trigger this effect forever (effect_update_depth_exceeded)
      const next = clampT0(tempo.countToSec(store.time) - (width * 0.15) / pps);
      if (Math.abs(next - t0) > 1e-6) t0 = next;
    }
  });

  $effect(() => {
    void [store.time, store.rev, store.curSet, width, pps, t0, height, peaks];
    schedule();
  });
  $effect(() => {
    if (width > 0 && !pps) fit();
  });
  $effect(() => {
    void minPps;
    if (pps && pps < minPps) clampView();
  });

  // ---- pointer gestures ----------------------------------------------------------------
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- plain gesture bookkeeping, not rendered
  const pts = new Map<number, { x: number; y: number }>();
  let mode: 'none' | 'marker' | 'pan' | 'pinch' = 'none';
  let startX = 0;
  let startT0 = 0;
  let moved = false;
  let lastDist = 0;

  const local = (e: PointerEvent) => {
    const r = canvas!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  function down(e: PointerEvent) {
    canvas!.setPointerCapture(e.pointerId);
    const p = local(e);
    pts.set(e.pointerId, p);
    if (pts.size === 2) {
      mode = 'pinch';
      const [a, b] = [...pts.values()];
      lastDist = Math.hypot(a.x - b.x, a.y - b.y);
      return;
    }
    const mx = xOf(tempo.beatToSec(0));
    const slop = e.pointerType === 'mouse' ? 14 : 24;
    if (Math.abs(p.x - mx) <= slop) {
      mode = 'marker';
    } else {
      mode = 'pan';
      startX = p.x;
      startT0 = t0;
      moved = false;
    }
  }
  function move(e: PointerEvent) {
    if (!pts.has(e.pointerId)) return;
    const p = local(e);
    pts.set(e.pointerId, p);
    if (mode === 'pinch' && pts.size >= 2) {
      const [a, b] = [...pts.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (lastDist > 0 && d > 0) zoomAt(d / lastDist, (a.x + b.x) / 2);
      lastDist = d;
    } else if (mode === 'marker') {
      store.setOffset(secOf(p.x));
    } else if (mode === 'pan') {
      if (Math.abs(p.x - startX) > 6) moved = true;
      if (moved) {
        t0 = startT0 - (p.x - startX) / pps;
        clampView();
      }
    }
  }
  function up(e: PointerEvent) {
    const p = pts.get(e.pointerId);
    pts.delete(e.pointerId);
    if (mode === 'marker' && e.type === 'pointerup') store.setOffset(secOf(local(e).x));
    if (mode === 'pan' && !moved && p) {
      const c = tempo.secToCount(secOf(p.x));
      store.scrubTo(Math.max(0, c));
    }
    if (pts.size === 0) mode = 'none';
    else if (mode === 'pinch') mode = 'none';
  }
  function wheel(e: WheelEvent) {
    e.preventDefault();
    const r = canvas!.getBoundingClientRect();
    if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
      t0 += (e.deltaX || e.deltaY) / pps;
      clampView();
    } else zoomAt(Math.exp(-e.deltaY * 0.0015), e.clientX - r.left);
  }
  function key(e: KeyboardEvent) {
    if (e.key === '+' || e.key === '=') zoomAt(1.5, width / 2);
    else if (e.key === '-') zoomAt(1 / 1.5, width / 2);
    else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && e.shiftKey) {
      t0 += (e.key === 'ArrowLeft' ? -0.2 : 0.2) * (width / pps);
      clampView();
    } else return;
    e.preventDefault();
    e.stopPropagation();
  }

  onMount(() => {
    type Reg = { info(): unknown; zoom(f: number): void; pan(sec: number): void };
    const reg: Reg = {
      info() {
        const r = canvas!.getBoundingClientRect();
        const mx = xOf(tempo.beatToSec(0));
        return {
          t0,
          pps,
          width,
          height,
          rect: { x: r.left, y: r.top, w: r.width, h: r.height },
          marker: { x: r.left + mx, y: r.top + 14 },
          offset: store.music.offset,
          loud: drawn,
          duration,
          playheadX: r.left + xOf(tempo.countToSec(store.time)),
        };
      },
      zoom: (f) => zoomAt(f, width / 2),
      pan(sec) {
        t0 += sec;
        clampView();
      },
    };
    (window as unknown as { __compasWave?: Reg }).__compasWave = reg;
    return () => {
      cancelAnimationFrame(raf);
      delete (window as unknown as { __compasWave?: Reg }).__compasWave;
    };
  });
</script>

<div class="wave" data-testid="waveform-box">
  <div class="cv" bind:this={box} bind:clientWidth={width} style:height="{height}px">
    <canvas
      bind:this={canvas}
      width={Math.round(width * devicePixelRatio)}
      height={Math.round(height * devicePixelRatio)}
      style:width="{width}px"
      style:height="{height}px"
      tabindex="0"
      aria-label={t('music.waveform')}
      onpointerdown={down}
      onpointermove={move}
      onpointerup={up}
      onpointercancel={up}
      onwheel={wheel}
      onkeydown={key}
      data-testid="waveform"
    ></canvas>
  </div>
  {#if zoomButtons}
    <div class="zoom">
      <button
        class="btn icon"
        aria-label={t('music.zoomOut')}
        title={t('music.zoomOut')}
        onclick={() => zoomAt(1 / 1.6, width / 2)}
        data-testid="wave-zoom-out"
      >
        −
      </button>
      <button
        class="btn icon"
        aria-label={t('music.zoomIn')}
        title={t('music.zoomIn')}
        onclick={() => zoomAt(1.6, width / 2)}
        data-testid="wave-zoom-in"
      >
        +
      </button>
      <button
        class="btn icon"
        aria-label={t('music.zoomFit')}
        title={t('music.zoomFit')}
        onclick={fit}
        data-testid="wave-zoom-fit"
      >
        ⤢
      </button>
    </div>
  {/if}
</div>

<style>
  .wave {
    position: relative;
    min-width: 0;
  }
  .cv {
    position: relative;
    width: 100%;
    border: 1px solid var(--line);
    border-radius: 10px;
    overflow: hidden;
  }
  canvas {
    display: block;
    touch-action: pan-y;
  }
  .zoom {
    position: absolute;
    right: 4px;
    top: 4px;
    display: flex;
    gap: 4px;
  }
  .zoom .btn {
    min-height: 44px;
    width: 44px;
    opacity: 0.92;
  }
</style>
