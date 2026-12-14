<script lang="ts">
  import { onMount, tick, untrack } from 'svelte';
  import '../editor/editor.css';
  import SetsStrip from '../editor/SetsStrip.svelte';
  import Transport from '../editor/Transport.svelte';
  import { loadProject } from '../lib/recovery';
  import { venueSize } from '../lib/model';
  import { t, settings } from '../lib/settings.svelte';
  import { go } from '../lib/router.svelte';
  import {
    defaultRegion,
    fitRegion,
    fitRectInto,
    fitView,
    revealRect,
    rotFor,
    screenToWorld,
    shouldRotate,
    worldToScreen,
    type View,
  } from '../lib/viewport';
  import { drawVenue } from '../lib/venueRenderer';
  import { drawScene } from '../lib/sceneRenderer';
  import { positionAt, setAt, TrailCache, trailSamples } from '../lib/animation';
  import { Player } from '../lib/player';
  import { Metronome } from '../lib/metronome';
  import { AudioEngine } from '../lib/audioEngine';
  import { MusicController } from '../lib/musicController.svelte';
  import type { Project } from '../lib/model';
  import { EditorStore } from '../lib/editorState.svelte';
  import { Interaction, type Tool } from '../lib/interaction';
  import { shapeTargets, controlPoints, type ShapeState } from '../lib/shapeTool';
  import { AnalysisClient } from '../lib/analysisClient';
  import { CollideController } from '../lib/collideController.svelte';
  import { collideSettingsOf, pairKey, type Issue } from '../lib/collisions';
  import { pairsWithin } from '../lib/spatialHash';
  import { formatReadout, readout } from '../lib/coords';
  import { selectionHandles } from '../lib/hit';
  import { bounds, type Pt, type Rect } from '../lib/geometry';

  let { id }: { id: string } = $props();

  type Sheet =
    'performers' | 'transform' | 'shapes' | 'templates' | 'path' | 'review' | 'view' | 'music' | null;

  let store = $state<EditorStore>();
  let canvas = $state<HTMLCanvasElement>();
  let box = $state<HTMLDivElement>();
  let tool = $state<Tool>(matchMedia('(pointer: coarse)').matches ? 'pan' : 'select');
  let sheet = $state<Sheet>(null);
  let exporting = $state(false);
  let sharing = $state(false);
  /** 3D view open over the canvas. */
  let view3d = $state(false);
  /** Open "Mi hoja" for the selected performer (after saving, so the sheet sees the latest edits). */
  async function openMySheet() {
    if (!store) return;
    const pid = store.selection.length === 1 ? store.selection[0] : '';
    await store.flush();
    go(`#/p/${store.project.id}/sheet${pid ? `/${encodeURIComponent(pid)}` : ''}`);
  }
  let shape = $state<ShapeState | null>(null);
  const client = new AnalysisClient();
  let collide = $state<CollideController>();
  let view: View = { scale: 1, ox: 0, oy: 0, rot: 0 };
  let size = { w: 0, h: 0 };
  let fitted = false;
  let raf = 0;
  let inter: Interaction | undefined;
  let sheetEl = $state<HTMLElement>();
  /** View before a sheet pushed the selection into the visible area, and the view we set; restored on close. */
  let preSheetView: View | null = null;
  let autoView: View | null = null;
  let lastFocus = 0;
  const engine = new AudioEngine();
  const metronome = new Metronome(engine);
  let ctl = $state<MusicController>();
  /** Room for the waveform strip under the canvas (a short landscape phone uses the music sheet instead). */
  const wideQuery = matchMedia('(min-width: 900px) and (min-height: 521px)');
  let wide = $state(wideQuery.matches);
  let player: Player | undefined;
  /** Plain (non-proxy) copy of the project, refreshed when `rev` changes: cheap to read every frame. */
  let plain: Project | undefined;
  let plainRev = -1;
  let trailCache: TrailCache | undefined;
  let trailKey = '';
  const frameStats = { frames: 0, totalMs: 0, maxMs: 0, times: [] as number[] };

  function snapshot(): Project {
    if (!plain || plainRev !== store!.rev) {
      plain = $state.snapshot(store!.project) as Project;
      plainRev = store!.rev;
    }
    return plain;
  }

  // svelte-ignore state_referenced_locally
  loadProject(id).then((p) => {
    if (p) store = new EditorStore(p);
    else location.replace('#/'); // deleted or bogus id: leave without a history loop
  });

  const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

  function draw() {
    raf = 0;
    if (!canvas || !store || !size.w || view3d) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const t0 = performance.now();
    const p = store.project;
    const pj = snapshot();
    const pal = {
      bg: css('--bg'),
      surface: css('--surface-2'),
      line: css('--line'),
      accent: css('--gold'),
      text: css('--text'),
    };
    drawVenue(ctx, p.venue, view, size.w, size.h, devicePixelRatio, pal, p.settings.showGrid);
    // playing or between sets: dots follow the clock and the canvas is read only
    const anim = !store.editable;
    const tlOpts = { tl: store.tl, easing: pj.settings.easing };
    const override = anim ? positionAt(pj, store.time, tlOpts) : (inter?.override ?? null);
    let trails = null;
    if (anim && store.trails) {
      const key = `${plainRev}|${pj.settings.easing}`;
      if (!trailCache || trailKey !== key) {
        trailCache = new TrailCache(pj, store.tl, pj.settings.easing);
        trailKey = key;
      }
      const ts = trailSamples(view.scale);
      trails = trailCache.trailsAt(store.time, ts.n, ts.dt);
    }
    const sel = new Set(store.selection);
    const curSet = Math.min(store.curSet, pj.sets.length - 1);
    let selBox = null;
    if (!anim && store.selection.length > 1) {
      const pos = store.positions();
      selBox = bounds(store.selection.filter((i) => pos[i]).map((i) => override?.[i] ?? pos[i]));
    }
    let shapeInput = null;
    if (shape && (sheet === 'shapes' || sheet === 'templates')) {
      const { w, h } = venueSize(p.venue);
      shapeInput = {
        points: shapeTargets(shape, store.selection.length, p.settings.snap, w, h),
        controls: controlPoints(shape),
      };
    }
    // collisions: ring every pair that is closer than the minimum right now (dragging, scrubbing, playing)
    let rings: Pt[] | undefined;
    if (p.settings.collideLive !== false && pj.performers.length > 1) {
      const cfg = collideSettingsOf(pj);
      const now = override ? { ...pj.sets[curSet].positions, ...override } : pj.sets[curSet].positions;
      const ids = pj.performers.map((x) => x.id).filter((id) => now[id]);
      const pairs = pairsWithin(
        ids.map((id) => now[id].x),
        ids.map((id) => now[id].y),
        cfg.minDist,
      );
      const seen: Record<string, true> = {};
      rings = [];
      for (const [i, j] of pairs) {
        if (cfg.ignore.has(pairKey(ids[i], ids[j]))) continue;
        for (const id of [ids[i], ids[j]]) {
          if (!seen[id]) {
            seen[id] = true;
            rings.push(now[id]);
          }
        }
      }
    }
    let pulse: { x: number; y: number; k: number } | null = null;
    const fl = collide?.flash;
    if (fl) {
      const left = fl.until - performance.now();
      if (left > 0) {
        pulse = { x: fl.x, y: fl.y, k: 1 - left / 2200 };
        schedule();
      }
    }
    let fixPreview: { a: Pt; b: Pt; ctrl: Pt } | null = null;
    const fx = collide?.fix;
    if (fx) {
      const a = pj.sets[fx.fix.setIndex - 1]?.positions[fx.fix.id];
      const b = pj.sets[fx.fix.setIndex]?.positions[fx.fix.id];
      if (a && b) fixPreview = { a, b, ctrl: fx.fix.ctrl };
    }
    drawScene(ctx, view, devicePixelRatio, pal, {
      rings,
      pulse,
      fixPreview,
      performers: pj.performers,
      set: pj.sets[curSet],
      prevSet: curSet > 0 ? pj.sets[curSet - 1] : undefined,
      selection: sel,
      override,
      anim,
      trails,
      ctrlOverride: inter?.ctrlOverride ?? null,
      easing: pj.settings.easing,
      ctrlHandles: anim ? [] : store.ctrlHandles(),
      showGhost: p.settings.showGhost,
      showPaths: p.settings.showPaths,
      selBox,
      transformHandles: sheet !== 'path',
      marquee: inter?.marquee ?? null,
      shape: shapeInput,
    });
    const ms = performance.now() - t0;
    frameStats.frames++;
    frameStats.totalMs += ms;
    frameStats.maxMs = Math.max(frameStats.maxMs, ms);
    if (frameStats.times.length < 2000) frameStats.times.push(ms);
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
      seek: (t: number) => store!.scrubTo(t),
      /** Seek the way the timeline does: keeps playing when playing. */
      scrub: (t: number) => store!.scrub(t),
      ctrlHandles: () => $state.snapshot(store!.ctrlHandles()),
      /** Draw timing since the last call (ms) for the performance test. */
      perf: () => {
        const sorted = [...frameStats.times].sort((a, b) => a - b);
        const r = {
          frames: frameStats.frames,
          totalMs: frameStats.totalMs,
          maxMs: frameStats.maxMs,
          avgMs: frameStats.frames ? frameStats.totalMs / frameStats.frames : 0,
          p95Ms: sorted.length ? sorted[Math.floor(sorted.length * 0.95)] : 0,
        };
        frameStats.frames = frameStats.totalMs = frameStats.maxMs = 0;
        frameStats.times = [];
        return r;
      },
      clicks: () => ({ ticks: metronome.ticks, accents: metronome.accents }),
      clickLog: () => metronome.log.splice(0),
      /** Audio engine state, sampled atomically with the animation clock (A/V sync tests). */
      audio: () => {
        const s = store!;
        return {
          loaded: engine.hasAudio,
          ready: s.audioReady,
          duration: engine.duration,
          currentTime: engine.rawTime(),
          running: engine.running,
          paused: engine.el.paused,
          failed: engine.failed,
          rate: engine.el.playbackRate,
          preservesPitch: engine.el.preservesPitch,
          ctxState: engine.ctx?.state ?? 'none',
          ctxTime: engine.ctx?.currentTime ?? 0,
          resumable: engine.resumable(s.time, s.tempo.countToSec(s.time)),
          latency: engine.latency(),
          wall: performance.now(),
          animSec: s.tempo.countToSec(s.time),
          sample: player?.sample ? { ...player.sample } : null,
          time: s.time,
          peaks: s.peaks ? { levels: s.peaks.levels.length, duration: s.peaks.duration } : s.peaks,
        };
      },
      panBy(dx: number, dy: number) {
        view = { ...view, ox: view.ox + dx, oy: view.oy + dy };
        schedule();
      },
      shape: () => (shape ? $state.snapshot(shape) : null),
      /** Collision review: current issues and a way to force and time a full analysis. */
      collide: {
        issues: () => $state.snapshot(collide?.issues ?? []),
        stats: () => ({
          runs: collide?.runs ?? 0,
          busy: collide?.busy ?? false,
          ms: collide?.lastMs ?? 0,
          recomputed: collide?.lastRecomputed ?? 0,
        }),
        runNow: async (force = true) => {
          const t0 = performance.now();
          const r = await collide!.run(force);
          return {
            wall: performance.now() - t0,
            ms: r?.ms ?? 0,
            recomputed: r?.recomputed ?? 0,
            count: r?.issues.length ?? 0,
          };
        },
        flash: () => (collide?.flash ? { ...collide.flash } : null),
        fix: () => (collide?.fix ? $state.snapshot(collide.fix) : null),
      },
      /** Rotate / scale handles of a multi-selection (page coordinates) and whether they are active. */
      selectionHandles: () => {
        const b = store!.selectionBounds();
        if (!b || store!.selection.length < 2) return null;
        const h = selectionHandles(b, view);
        const r = canvas!.getBoundingClientRect();
        const rot = worldToScreen(view, h.rotate.x, h.rotate.y);
        const sc = worldToScreen(view, h.scale.x, h.scale.y);
        return {
          active: sheet !== 'path',
          rotate: { x: r.left + rot.x, y: r.top + rot.y },
          scale: { x: r.left + sc.x, y: r.top + sc.y },
        };
      },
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
          time: s.time,
          total: s.total,
          playing: s.playing,
          editable: s.editable,
          anim: setAt(s.tl, s.time),
          animPositions: positionAt($state.snapshot(s.project) as Project, s.time),
          settings: $state.snapshot(s.project.settings),
          music: $state.snapshot(s.music),
          measureLabels: [...s.setMeasureLabels],
          arrive: [...s.tl.arrive],
          musicVolume: s.musicVolume,
          clickVolume: s.clickVolume,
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
      draw(); // resizing clears the canvas: redraw now, not on the next frame
    });
    ro.observe(box);
    exposeHook();
    const onWide = () => (wide = wideQuery.matches);
    wideQuery.addEventListener('change', onWide);

    const onKey = (e: KeyboardEvent) => {
      const tgt = e.target as HTMLElement;
      const typing = tgt.closest('input, textarea, select, [contenteditable]') !== null;
      if (e.code === 'Space' && !typing && inter) {
        e.preventDefault(); // also stops a focused button from "clicking" on Space
        if (e.repeat) return;
        if (e.type === 'keydown') {
          inter.spaceDown = true;
          inter.spacePanned = false;
        } else {
          inter.spaceDown = false;
          // Space alone plays / pauses; Space held while dragging pans (handled in Interaction)
          if (!inter.spacePanned) togglePlay();
        }
        return;
      }
      if (e.type === 'keydown' && e.key === 'Escape' && store) {
        if (view3d) {
          view3d = false;
          return;
        }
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
      // the 3D view turns, tilts and zooms with the arrows: they must not step the clock or nudge dots
      if (view3d && k.startsWith('arrow')) return;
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
      } else if (k === 'home') {
        e.preventDefault();
        store.scrubTo(0);
      } else if (k === 'end') {
        e.preventDefault();
        store.scrubTo(store.total);
      } else if ((k === 'arrowleft' || k === 'arrowright') && !store.selection.length) {
        e.preventDefault();
        if (k === 'arrowleft') store.prevCount();
        else store.nextCount();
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
      wideQuery.removeEventListener('change', onWide);
      offInter?.();
      player?.stop();
      ctl?.dispose();
      collide?.dispose();
      client.dispose();
      engine.close();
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
      editable: () => s.editable,
      playing: () => s.playing,
      pause: () => s.pause(),
      ctrlHandles: () => s.ctrlHandles(),
      transformHandles: () => sheet !== 'path',
      getShape: () => (sheet === 'shapes' || sheet === 'templates' ? shape : null),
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

  function togglePlay() {
    if (!store) return;
    if (!store.playing && (store.metronome || engine.hasAudio)) metronome.prime();
    store.togglePlay();
  }
  // the clock runs in requestAnimationFrame while playing
  $effect(() => {
    if (!store) return;
    const playing = store.playing;
    player ??= new Player(store, engine, metronome);
    // start / stop read the clock and the tempo map: those must not re-run this effect
    const pl = player;
    untrack(() => (playing ? pl.start() : pl.stop()));
  });
  // no editing sheets while playing or between sets
  $effect(() => {
    if (store && !store.editable && sheet && sheet !== 'view' && sheet !== 'music' && sheet !== 'review')
      sheet = null;
  });

  // load the project's saved audio once
  $effect(() => {
    if (!store || ctl) return;
    ctl = new MusicController(store, engine);
    void ctl.init();
  });
  $effect(() => {
    if (store) engine.setMusicVolume(store.musicVolume);
  });
  $effect(() => {
    if (store) engine.setClickVolume(store.clickVolume);
  });
  // paused: keep the audio's playhead on the animation's
  $effect(() => {
    if (!store || !store.audioReady || store.playing) return;
    const sec = store.tempo.countToSec(store.time);
    if (!engine.resumable(store.time, sec)) engine.seek(sec);
  });

  // redraw when anything visible changes
  $effect(() => {
    void settings.theme;
    if (store) {
      void store.time;
      void store.trails;
      void store.editable;
      void store.project.settings.easing;
      void store.rev;
      void store.selection.length;
      void store.curSet;
      void store.selection.join(',');
      void store.project.settings.collideLive;
      void collide?.fix;
      void collide?.flash;
    }
    void shape;
    void sheet;
    schedule();
  });
  /** Part of the canvas a sheet leaves uncovered (bottom sheet on phones, left panel on desktop). */
  function usableRect(): Rect {
    const full = { x: 0, y: 0, w: size.w, h: size.h };
    if (!sheetEl || !box) return full;
    const s = sheetEl.getBoundingClientRect();
    const b = box.getBoundingClientRect();
    if (s.width > b.width * 0.6) return { x: 0, y: 0, w: size.w, h: Math.max(96, s.top - b.top - 8) };
    const right = s.right - b.left + 8;
    return { x: right, y: 0, w: Math.max(96, size.w - right), h: size.h };
  }

  /** World rect of what the open sheet is about: shape points or the selection. */
  function sheetTargets(): Rect | null {
    if (!store) return null;
    let pts: Pt[];
    if (sheet === 'review') {
      const f = collide?.flash;
      return f ? { x: f.x - 3, y: f.y - 3, w: 6, h: 6 } : null;
    }
    if ((sheet === 'shapes' || sheet === 'templates') && shape) {
      const { w, h } = venueSize(store.project.venue);
      pts = [
        ...shapeTargets(shape, store.selection.length, store.project.settings.snap, w, h),
        ...controlPoints(shape),
      ];
    } else {
      const pos = store.positions();
      pts = store.selection.filter((i) => pos[i]).map((i) => pos[i]);
    }
    return bounds(pts);
  }

  function revealForSheet() {
    if (!sheet || !size.w) return;
    const r = sheetTargets();
    if (!r) return;
    const nv = revealRect(view, r, usableRect(), 56);
    if (nv === view) return;
    preSheetView ??= view;
    view = autoView = nv;
    schedule();
  }

  function restoreAfterSheet() {
    const same = (a: View, b: View) =>
      a.scale === b.scale && a.ox === b.ox && a.oy === b.oy && a.rot === b.rot;
    if (preSheetView && autoView && same(view, autoView)) {
      view = preSheetView;
      schedule();
    }
    preSheetView = autoView = null;
  }

  /** Zoom to the selection (new performers), inside the area the sheet leaves free. */
  function fitSelection() {
    if (!store || !size.w) return;
    const pos = store.positions();
    const r = bounds(store.selection.filter((i) => pos[i]).map((i) => pos[i]));
    if (!r) return;
    const m = 1.5;
    const padded = { x: r.x - m, y: r.y - m, w: r.w + 2 * m, h: r.h + 2 * m };
    const nv = fitRectInto(padded, usableRect(), view.rot, 36, 18);
    view = nv;
    preSheetView = autoView = null; // intentional change: keep it when the sheet closes
    schedule();
  }

  // a sheet's content can grow after it opens (hints, legends): keep the selection above it
  $effect(() => {
    if (!sheetEl) return;
    const ro = new ResizeObserver(() => revealForSheet());
    ro.observe(sheetEl);
    return () => ro.disconnect();
  });

  const shapeKind = $derived(shape?.kind);
  // keep what the open sheet is about above the sheet; fit new performers; undo the shift on close
  $effect(() => {
    if (!store) return;
    const seq = store.focusSeq;
    void store.selection.join(',');
    void shapeKind;
    const open = sheet;
    const focus = seq !== lastFocus;
    lastFocus = seq;
    if (!open && !focus) {
      restoreAfterSheet();
      return;
    }
    void tick().then(focus ? fitSelection : revealForSheet);
  });
  // re-fit when the rotation preference changes
  $effect(() => {
    void settings.rotateView;
    if (store && size.w) fit();
  });
  $effect(() => {
    if (sheet !== 'shapes' && sheet !== 'templates') shape = null;
  });
  // collision review: start with the project, then redo it (debounced, in a worker) after every change
  $effect(() => {
    if (!store || collide) return;
    collide = new CollideController(store, client);
    store.collide = collide;
    collide.schedule(true);
  });
  $effect(() => {
    if (!store || !collide) return;
    void store.rev;
    collide.schedule();
  });

  /** Review: go to the set and count of a problem, select who is involved, flash the spot. */
  function jumpToIssue(i: Issue) {
    if (!store) return;
    store.pause();
    if (i.phase === 'set') store.goSet(i.setIndex);
    else store.scrubTo(i.tAt);
    store.select([i.a, ...(i.b ? [i.b] : [])]);
    collide?.focus(i.x, i.y);
    void tick().then(revealForSheet);
  }

  const single = $derived(
    store && store.selection.length === 1 ? store.positions()[store.selection[0]] : undefined,
  );
  const coord = $derived(
    store && single ? formatReadout(readout(store.project.venue, single.x, single.y), t) : null,
  );
  // the flat canvas was not drawn while the 3D view covered it
  $effect(() => {
    if (!view3d) schedule();
  });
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
        disabled={!store.canUndo || !store.editable}
        onclick={() => store!.undo()}
        data-testid="undo"
      >
        ↶
      </button>
      <button
        class="btn icon"
        aria-label={t('editor.redo')}
        title="Ctrl+Shift+Z"
        disabled={!store.canRedo || !store.editable}
        onclick={() => store!.redo()}
        data-testid="redo"
      >
        ↷
      </button>
    {/if}
    <button class="btn icon" aria-label={t('editor.fit')} onclick={fit} data-testid="fit">⤢</button>
  </header>

  <div class="canvas-box">
    {#if store && !store.editable}
      <!-- in the flow, above the venue: it never covers the canvas -->
      <div class="ro-bar" data-testid="info" role="status">
        <span data-testid="readonly-note">
          {store.playing ? t('anim.playingHint') : t('anim.readonly')}
        </span>
        {#if !store.playing}
          <button class="btn back" onclick={() => store!.returnToSet()} data-testid="return-to-set">
            {t('anim.return')}
          </button>
        {/if}
      </div>
    {/if}
    <div class="stage" bind:this={box}>
      <canvas bind:this={canvas} data-testid="venue-canvas"></canvas>

      {#if store && store.editable}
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

      {#if view3d && store}
        {#await import('../editor/View3D.svelte') then { default: View3D }}
          <View3D
            project={snapshot()}
            tl={store.tl}
            time={store.time}
            playing={store.playing}
            highlight={store.selection[0]}
            onclose={() => (view3d = false)}
          />
        {/await}
      {/if}

      {#if store && sheet}
        <aside
          class="sheet card"
          class:musicwide={sheet === 'music'}
          bind:this={sheetEl}
          data-testid="sheet"
          aria-label={t(`sheet.${sheet}`)}
        >
          <button
            class="close"
            aria-label={t('common.close')}
            onclick={() => (sheet = null)}
            data-testid="sheet-close"
          >
            ×
          </button>
          {#if sheet === 'performers'}
            {#await import('../editor/PerformersSheet.svelte') then { default: PerformersSheet }}
              <PerformersSheet {store} />
            {/await}
          {:else if sheet === 'transform'}
            {#await import('../editor/TransformSheet.svelte') then { default: TransformSheet }}
              <TransformSheet {store} />
            {/await}
          {:else if sheet === 'shapes'}
            {#await import('../editor/ShapesSheet.svelte') then { default: ShapesSheet }}
              <ShapesSheet
                {store}
                bind:shape
                getView={() => view}
                canvasSize={() => size}
                {client}
                onclose={() => (sheet = null)}
              />
            {/await}
          {:else if sheet === 'templates'}
            {#await import('../editor/TemplatesSheet.svelte') then { default: TemplatesSheet }}
              <TemplatesSheet
                {store}
                bind:shape
                getView={() => view}
                canvasSize={() => size}
                {client}
                onclose={() => (sheet = null)}
              />
            {/await}
          {:else if sheet === 'review' && collide}
            {#await import('../editor/ReviewSheet.svelte') then { default: ReviewSheet }}
              <ReviewSheet {store} {collide} onjump={jumpToIssue} />
            {/await}
          {:else if sheet === 'path'}
            {#await import('../editor/PathSheet.svelte') then { default: PathSheet }}
              <PathSheet {store} />
            {/await}
          {:else if sheet === 'view'}
            {#await import('../editor/ViewSheet.svelte') then { default: ViewSheet }}
              <ViewSheet
                {store}
                onfit={fit}
                onsheet={() => void openMySheet()}
                onexport={() => (exporting = true)}
                onshare={() => (sharing = true)}
              />
            {/await}
          {:else if sheet === 'music' && ctl}
            {#await import('../editor/MusicSheet.svelte') then { default: MusicSheet }}
              <MusicSheet {store} {ctl} {engine} {wide} />
            {/await}
          {/if}
        </aside>
      {/if}
    </div>
  </div>

  <div class="tools" role="toolbar" aria-label={t('editor.tools')}>
    <button
      class="tbtn"
      class:sel={tool === 'pan'}
      aria-pressed={tool === 'pan'}
      onclick={() => (tool = 'pan')}
      title={t('tool.pan')}
      aria-label={t('tool.pan')}
      data-testid="tool-pan"
    >
      ✥<small>{t('tool.pan')}</small>
    </button>
    <button
      class="tbtn"
      class:sel={tool === 'select'}
      aria-pressed={tool === 'select'}
      onclick={() => (tool = 'select')}
      title={t('tool.select')}
      aria-label={t('tool.select')}
      data-testid="tool-select"
    >
      ⬚<small>{t('tool.select')}</small>
    </button>
    <button
      class="tbtn"
      class:sel={sheet === 'performers'}
      disabled={!store?.editable}
      onclick={() => toggleSheet('performers')}
      title={t('tool.performers')}
      aria-label={t('tool.performers')}
      data-testid="open-performers"
    >
      ●<small>{t('tool.performers')}</small>
    </button>
    <button
      class="tbtn"
      class:sel={sheet === 'transform'}
      disabled={!store?.editable}
      onclick={() => toggleSheet('transform')}
      title={t('tool.transform')}
      aria-label={t('tool.transform')}
      data-testid="open-transform"
    >
      ⟳<small>{t('tool.transform')}</small>
    </button>
    <button
      class="tbtn"
      class:sel={sheet === 'shapes'}
      disabled={!store?.editable}
      onclick={() => toggleSheet('shapes')}
      title={t('tool.shapes')}
      aria-label={t('tool.shapes')}
      data-testid="open-shapes"
    >
      ◠<small>{t('tool.shapes')}</small>
    </button>
    <button
      class="tbtn"
      class:sel={sheet === 'templates'}
      disabled={!store?.editable}
      onclick={() => toggleSheet('templates')}
      title={t('tool.templates')}
      aria-label={t('tool.templates')}
      data-testid="open-templates"
    >
      ✦<small>{t('tool.templates')}</small>
    </button>
    <button
      class="tbtn"
      class:sel={sheet === 'path'}
      disabled={!store?.editable}
      onclick={() => toggleSheet('path')}
      title={t('tool.path')}
      aria-label={t('tool.path')}
      data-testid="open-path"
    >
      ⤳<small>{t('tool.path')}</small>
    </button>
    <button
      class="tbtn"
      class:sel={sheet === 'review'}
      onclick={() => toggleSheet('review')}
      title={t('tool.review')}
      aria-label={t('tool.review')}
      data-testid="open-review"
    >
      ⚠<small>{t('tool.review')}</small>
      {#if collide && collide.issues.length}
        <span class="tbadge" data-testid="review-badge">{collide.issues.length}</span>
      {/if}
    </button>
    <button
      class="tbtn"
      class:sel={sheet === 'music'}
      onclick={() => toggleSheet('music')}
      title={t('tool.music')}
      aria-label={t('tool.music')}
      data-testid="open-music"
    >
      ♪<small>{t('tool.music')}</small>
    </button>
    <button
      class="tbtn"
      class:sel={sheet === 'view'}
      onclick={() => toggleSheet('view')}
      title={t('tool.view')}
      aria-label={t('tool.view')}
      data-testid="open-view"
    >
      ☰<small>{t('tool.view')}</small>
    </button>
    <button
      class="tbtn"
      class:sel={view3d}
      aria-pressed={view3d}
      onclick={() => (view3d = !view3d)}
      title={t('view3d.toggle')}
      aria-label={t('view3d.toggle')}
      data-testid="open-3d"
    >
      ◈<small>3D</small>
    </button>
  </div>

  <div class="timearea">
    {#if store}<Transport {store} {wide} ontoggle={togglePlay} onclickprime={() => metronome.prime()} />{/if}
  </div>

  <div class="setsarea">
    {#if store}<SetsStrip {store} />{/if}
  </div>
</section>

{#if sharing && store}
  {#await import('./ShareDialog.svelte') then { default: ShareDialog }}
    <ShareDialog
      project={$state.snapshot(store.project) as Project}
      performerId={store.selection.length === 1 ? store.selection[0] : undefined}
      onclose={() => (sharing = false)}
    />
  {/await}
{/if}

{#if exporting && store}
  {#await import('./ExportDialog.svelte') then { default: ExportDialog }}
    <ExportDialog
      project={$state.snapshot(store.project) as Project}
      performerId={store.selection.length === 1 ? store.selection[0] : undefined}
      onclose={() => (exporting = false)}
    />
  {/await}
{/if}

<style>
  .editor {
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: auto minmax(0, 1fr) auto auto auto;
    grid-template-areas: 'head' 'canvas' 'tools' 'time' 'sets';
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
    min-height: 0;
    overflow: hidden;
    display: flex;
    flex-direction: column;
  }
  .stage {
    position: relative;
    flex: 1;
    min-height: 0;
  }
  .ro-bar {
    flex: none;
    min-height: 52px;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 12px;
    padding: 4px 12px;
    background: var(--surface);
    border-bottom: 1px solid var(--line);
    font-size: 0.85rem;
  }
  .ro-bar .back {
    min-height: 44px;
    padding: 0 14px;
    margin-left: auto;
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
    display: grid;
    gap: 6px;
  }
  .sheet :global(h2) {
    padding-right: 44px;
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
    gap: 2px;
    padding: 4px 6px;
    background: var(--surface);
    border-top: 1px solid var(--line);
    overflow: auto;
    scrollbar-width: none;
  }
  /* buttons share the row when it fits and scroll when it does not ("space-around" would clip the first ones) */
  .tools :global(.tbtn) {
    flex: 1 0 auto;
    min-width: 52px;
  }
  .tools :global(.tbtn small) {
    max-width: 100%;
    overflow-wrap: anywhere;
    text-align: center;
  }
  .setsarea {
    grid-area: sets;
    min-width: 0;
  }
  .timearea {
    grid-area: time;
    min-width: 0;
  }
  @media (min-width: 900px) {
    .editor {
      grid-template-columns: 88px minmax(0, 1fr) 230px;
      grid-template-rows: auto minmax(0, 1fr) auto;
      grid-template-areas: 'head head head' 'tools canvas sets' 'tools time sets';
    }
    .tools {
      flex-direction: column;
      gap: 6px;
      padding: 8px 4px;
      border-top: 0;
      border-right: 1px solid var(--line);
    }
    .tools :global(.tbtn) {
      flex: none;
      min-width: 0;
      width: 100%;
      padding: 2px 2px;
    }
    .tools :global(.tbtn small) {
      font-size: 0.68rem;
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
    .sheet.musicwide {
      width: min(600px, 62%);
    }
    .info {
      left: auto;
      right: 8px;
    }
  }
  /* phone in landscape: a compact two-column rail, icons only (names are in the tooltips) */
  @media (min-width: 900px) and (max-height: 520px) {
    .editor {
      grid-template-columns: 104px minmax(0, 1fr) 230px;
    }
    .tools {
      display: grid;
      grid-template-columns: repeat(2, 44px);
      grid-auto-rows: 44px;
      justify-content: center;
      align-content: start;
      gap: 4px;
    }
    .tools :global(.tbtn) {
      min-height: 44px;
      height: 44px;
      width: 44px;
      border-radius: 12px;
    }
    .tools :global(.tbtn small) {
      display: none;
    }
  }
</style>
