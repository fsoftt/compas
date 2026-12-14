<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { SvelteMap } from 'svelte/reactivity';
  import '../editor/editor.css';
  import Transport from '../editor/Transport.svelte';
  import { EditorStore } from '../lib/editorState.svelte';
  import { positionAt, setAt } from '../lib/animation';
  import { AudioEngine } from '../lib/audioEngine';
  import { AUDIO_ACCEPT, checkAudioFile } from '../lib/audioFile';
  import { Metronome } from '../lib/metronome';
  import { newId, type Project } from '../lib/model';
  import { Player } from '../lib/player';
  import { go } from '../lib/router.svelte';
  import { settings, t } from '../lib/settings.svelte';
  import { saveProject } from '../lib/storage';
  import { deleteFile, readFile, writeFile } from '../lib/opfs';
  import { focusTrap } from '../lib/focusTrap';
  import type { SharedShow } from '../lib/shareCodec';
  import { showKey } from '../lib/shareLink';
  import { getReceivedShow, loadShowAudio, showWhoKey } from '../lib/shows';
  import { performerTitle } from '../lib/sheets';
  import { drawVenue } from '../lib/venueRenderer';
  import { drawScene } from '../lib/sceneRenderer';
  import {
    defaultRegion,
    fitRegion,
    rotFor,
    shouldRotate,
    zoomAt,
    fitView,
    type View,
  } from '../lib/viewport';
  import { venueSize } from '../lib/model';

  /** `data`: a link (`#/v/...`). `showId`: a show received as a file and kept on this device (`#/s/<id>`). */
  let { data = '', performer, showId }: { data?: string; performer?: string; showId?: string } = $props();

  let show = $state.raw<SharedShow>();
  let store = $state<EditorStore>();
  let failed = $state(false);
  let canvas = $state<HTMLCanvasElement>();
  let box = $state<HTMLDivElement>();
  let me = $state('');
  let asking = $state(false);
  let pick = $state('');
  let sheetOpen = $state(false);
  let view3d = $state(false);
  let saving = $state(false);
  let musicNote = $state('');
  let musicOn = $state(false);
  let fileInput = $state<HTMLInputElement>();
  let view: View = { scale: 1, ox: 0, oy: 0, rot: 0 };
  let size = { w: 0, h: 0 };
  let raf = 0;
  let plain: Project | undefined;
  const engine = new AudioEngine();
  const metronome = new Metronome(engine);
  let player: Player | undefined;
  // svelte-ignore state_referenced_locally
  const storeKey = showId ? showWhoKey(showId) : `compas.viewer.${showKey(data)}`;

  function start(s: SharedShow) {
    plain = s.project;
    const st = new EditorStore(s.project);
    // read only: nothing of this show is ever written to storage
    st.flush = () => Promise.resolve();
    st.flushNow = () => {};
    store = st;
    show = s;
    if (s.lang && !settings.langChosen) settings.useLang(s.lang);
    const ids = new Set(s.project.performers.map((p) => p.id));
    let saved = '';
    try {
      saved = localStorage.getItem(storeKey) ?? '';
    } catch {
      /* storage blocked */
    }
    // a per-performer link is for that person; otherwise ?p=, then what this device remembers
    if (s.focus && ids.has(s.focus)) me = s.focus;
    else if (performer && ids.has(performer)) setMe(performer);
    else if (saved && ids.has(saved)) me = saved;
    else if (saved !== '-' && ids.size > 0) {
      asking = true;
      pick = s.project.performers[0].id;
    }
  }

  // ---- load: decode, validate, remember who I am ----------------------------------------------------
  // svelte-ignore state_referenced_locally
  const received = showId;
  if (received) {
    void getReceivedShow(received)
      .then(async (rec) => {
        if (!rec) throw new Error('missing');
        start({
          project: rec.project,
          anonymous: false,
          ...(rec.audio
            ? { audioHint: { name: rec.audio.name, duration: rec.project.music?.audio?.duration ?? 0 } }
            : {}),
        });
        const file = await loadShowAudio(rec);
        if (file) await loadMusic(file, true);
      })
      .catch(() => (failed = true));
  } else {
    void import('../lib/shareCodec')
      .then((m) => {
        start(m.decodeShare(data));
        void restoreMusic();
      })
      .catch(() => (failed = true));
  }

  function setMe(id: string) {
    me = id;
    try {
      localStorage.setItem(storeKey, id || '-');
    } catch {
      /* storage blocked */
    }
  }
  const mine = $derived(show?.project.performers.find((p) => p.id === me));

  // ---- drawing ------------------------------------------------------------------------------------
  const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  function draw() {
    raf = 0;
    if (!canvas || !store || !plain || !size.w || view3d) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const pj = plain;
    const pal = {
      bg: css('--bg'),
      surface: css('--surface-2'),
      line: css('--line'),
      accent: css('--gold'),
      text: css('--text'),
    };
    drawVenue(ctx, pj.venue, view, size.w, size.h, devicePixelRatio, pal, true);
    const curSet = Math.min(store.curSet, pj.sets.length - 1);
    drawScene(ctx, view, devicePixelRatio, pal, {
      performers: pj.performers,
      set: pj.sets[curSet],
      prevSet: curSet > 0 ? pj.sets[curSet - 1] : undefined,
      selection: new Set(me ? [me] : []),
      override: positionAt(pj, store.time, { tl: store.tl, easing: pj.settings.easing }),
      anim: true,
      trails: null,
      easing: pj.settings.easing,
      showGhost: false,
      showPaths: false,
      selBox: null,
      marquee: null,
    });
  }
  const schedule = () => {
    if (!raf) raf = requestAnimationFrame(draw);
  };
  function fit() {
    if (!plain || !size.w) return;
    const rot = rotFor(shouldRotate(settings.rotateView, plain.venue, size.w, size.h));
    // zoom to the whole show, not the whole street
    const { w, h } = venueSize(plain.venue);
    view =
      plain.venue.type === 'street'
        ? fitRegion(defaultRegion(plain.venue), size.w, size.h, rot)
        : fitView(w, h, size.w, size.h, 12, rot);
    schedule();
  }
  // redraw whenever the clock, the selection or the layout changes
  $effect(() => {
    void store?.time;
    void me;
    void view3d;
    schedule();
  });

  // clock
  $effect(() => {
    if (!store) return;
    const playing = store.playing;
    player ??= new Player(store, engine, metronome);
    const pl = player;
    untrack(() => (playing ? pl.start() : pl.stop()));
  });
  function togglePlay() {
    if (!store) return;
    if (!store.playing && (store.metronome || engine.hasAudio)) void metronome.prime();
    store.togglePlay();
  }

  // ---- pan / zoom with the pointer ----------------------------------------------------------------
  const pts = new SvelteMap<number, { x: number; y: number }>();
  let pinch = 0;
  function pdown(e: PointerEvent) {
    canvas?.setPointerCapture(e.pointerId);
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 2) {
      const [a, b] = [...pts.values()];
      pinch = Math.hypot(a.x - b.x, a.y - b.y);
    }
  }
  function pmove(e: PointerEvent) {
    const p = pts.get(e.pointerId);
    if (!p || !canvas) return;
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    p.x = e.clientX;
    p.y = e.clientY;
    if (pts.size >= 2) {
      const [a, b] = [...pts.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const r = canvas.getBoundingClientRect();
      if (pinch > 0)
        view = zoomAt(view, d / pinch, (a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top, 0.5, 400);
      pinch = d;
    }
    view = { ...view, ox: view.ox + dx / Math.max(1, pts.size), oy: view.oy + dy / Math.max(1, pts.size) };
    schedule();
  }
  const pup = (e: PointerEvent) => {
    pts.delete(e.pointerId);
    pinch = 0;
  };
  function wheel(e: WheelEvent) {
    e.preventDefault();
    const r = canvas!.getBoundingClientRect();
    view = zoomAt(view, Math.exp(-e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top, 0.5, 400);
    schedule();
  }

  // ---- music from a local file ---------------------------------------------------------------------
  // The last music file picked is kept on this device (one slot, so storage stays small) and comes back
  // by itself the next time the same show is opened.
  const AUDIO_FILE = 'viewer-audio';
  const AUDIO_META = 'compas.viewer.audio';
  async function rememberMusic(file: File) {
    try {
      await writeFile(AUDIO_FILE, file);
      localStorage.setItem(AUDIO_META, JSON.stringify({ key: storeKey, name: file.name, type: file.type }));
    } catch {
      /* no storage: the file just has to be picked again */
    }
  }
  async function forgetMusic() {
    try {
      const m = JSON.parse(localStorage.getItem(AUDIO_META) ?? 'null') as { key?: string } | null;
      if (m?.key !== storeKey) return;
      localStorage.removeItem(AUDIO_META);
      await deleteFile(AUDIO_FILE);
    } catch {
      /* nothing to forget */
    }
  }
  async function restoreMusic() {
    try {
      const m = JSON.parse(localStorage.getItem(AUDIO_META) ?? 'null') as {
        key?: string;
        name?: string;
        type?: string;
      } | null;
      if (m?.key !== storeKey || !m.name) return;
      const blob = await readFile(AUDIO_FILE);
      if (blob && !musicOn) await loadMusic(new File([blob], m.name, { type: m.type ?? blob.type }), true);
    } catch {
      /* ignore */
    }
  }

  async function loadMusic(file: File | undefined, restoring = false) {
    if (!file || !store || !show) return;
    musicNote = '';
    const check = checkAudioFile(file, (m) => document.createElement('audio').canPlayType(m) !== '');
    if (!check.ok) {
      musicNote = t(`viewer.music.${check.reason}`);
      return;
    }
    try {
      await engine.load(file);
    } catch {
      musicNote = t('viewer.music.decode');
      return;
    }
    store.audioReady = true;
    musicOn = true;
    const hint = show.audioHint;
    const sameName = !!hint && hint.name.toLowerCase() === file.name.toLowerCase();
    const sameLen = !!hint && hint.duration > 0 && Math.abs(engine.duration - hint.duration) < 1.5;
    const fits = !hint || sameName || sameLen;
    musicNote = fits ? t('viewer.music.ok') : t('viewer.music.mismatch', { name: hint.name });
    if (fits && !restoring && !showId) void rememberMusic(file);
  }
  function unloadMusic() {
    engine.unload();
    if (store) store.audioReady = false;
    musicOn = false;
    musicNote = '';
    if (!showId) void forgetMusic();
  }

  // ---- save a copy -------------------------------------------------------------------------------------
  async function saveCopy() {
    if (!show || saving) return;
    saving = true;
    try {
      const p = structuredClone($state.snapshot(show.project)) as Project;
      p.id = newId();
      p.createdAt = p.updatedAt = Date.now();
      if (show.anonymous) p.name = t('viewer.copyName');
      await saveProject(p, p.updatedAt);
      go(`#/p/${p.id}`);
    } catch {
      saving = false;
    }
  }

  function exposeHook() {
    (window as unknown as { __compas: unknown }).__compas = {
      viewer: true,
      seek: (x: number) => store!.scrubTo(x),
      scrub: (x: number) => store!.scrub(x),
      me: () => me,
      audio: () => ({
        loaded: engine.hasAudio,
        duration: engine.duration,
        currentTime: engine.rawTime(),
        paused: engine.el.paused,
        running: engine.running,
        animSec: store!.tempo.countToSec(store!.time),
        time: store!.time,
      }),
      state: () => {
        const s = store!;
        return {
          time: s.time,
          total: s.total,
          playing: s.playing,
          curSet: s.curSet,
          anim: setAt(s.tl, s.time),
          animPositions: positionAt(plain!, s.time, { tl: s.tl }),
          performers: plain!.performers.map((p) => ({ id: p.id, label: p.label })),
          sets: plain!.sets.length,
          name: plain!.name,
          view: { ...view },
          audioLoaded: musicOn,
        };
      },
    };
  }

  onMount(() => {
    const ro = new ResizeObserver(() => {
      if (!box || !canvas) return;
      const r = box.getBoundingClientRect();
      const first = !size.w;
      size = { w: r.width, h: r.height };
      canvas.width = Math.round(r.width * devicePixelRatio);
      canvas.height = Math.round(r.height * devicePixelRatio);
      if (first || settings.rotateView === 'auto') fit();
      schedule();
    });
    if (box) ro.observe(box);
    canvas?.addEventListener('wheel', wheel, { passive: false });
    exposeHook();
    const onKey = (e: KeyboardEvent) => {
      if (!store) return;
      const typing = (e.target as HTMLElement).closest('input, textarea, select') !== null;
      if (e.code === 'Space' && !typing) {
        e.preventDefault();
        if (e.type === 'keyup') togglePlay();
      } else if (e.type === 'keydown' && e.key === 'Escape' && view3d) view3d = false;
    };
    addEventListener('keydown', onKey);
    addEventListener('keyup', onKey);
    return () => {
      ro.disconnect();
      canvas?.removeEventListener('wheel', wheel);
      removeEventListener('keydown', onKey);
      removeEventListener('keyup', onKey);
      player?.stop();
      engine.close();
      cancelAnimationFrame(raf);
      delete (window as unknown as { __compas?: unknown }).__compas;
    };
  });
</script>

<section class="viewer editor-root" data-testid="viewer">
  <header>
    <button
      class="btn icon"
      aria-label={t('project.back')}
      onclick={() => go('#/')}
      data-testid="viewer-back"
    >
      ←
    </button>
    <h1 data-testid="viewer-title">{show?.project.name ?? ''}</h1>
    <span class="badge" data-testid="viewer-readonly">{t('viewer.readonly')}</span>
    <button
      class="btn lang"
      aria-label={`${t('settings.language')}: ${settings.lang === 'es' ? 'English' : 'Español'}`}
      onclick={() => settings.setLang(settings.lang === 'es' ? 'en' : 'es')}
      data-testid="viewer-lang"
    >
      {settings.lang === 'es' ? 'EN' : 'ES'}
    </button>
  </header>

  {#if failed}
    <div class="fail card" role="alert" data-testid="viewer-error">
      <h2>{t('viewer.badLink')}</h2>
      <p class="muted">{t('viewer.badLinkText')}</p>
      <button class="btn primary" onclick={() => go('#/')}>{t('viewer.home')}</button>
    </div>
  {:else}
    <div class="canvas-box" bind:this={box}>
      <canvas
        bind:this={canvas}
        onpointerdown={pdown}
        onpointermove={pmove}
        onpointerup={pup}
        onpointercancel={pup}
        data-testid="viewer-canvas"
      ></canvas>
      {#if mine}
        <div class="who-chip card" data-testid="viewer-me">
          <span class="dot" style:background={mine.color}></span>{performerTitle(mine)}
        </div>
      {/if}
      {#if view3d && store && show}
        {#await import('../editor/View3D.svelte') then { default: View3D }}
          <View3D
            project={show.project}
            tl={store.tl}
            time={store.time}
            playing={store.playing}
            highlight={me || undefined}
            onclose={() => (view3d = false)}
          />
        {/await}
      {/if}
    </div>

    <div class="tools" role="toolbar" aria-label={t('editor.tools')}>
      <button
        class="tbtn"
        onclick={() => ((pick = me || (show?.project.performers[0]?.id ?? '')), (asking = true))}
        data-testid="viewer-who"
        aria-label={t('viewer.who')}
      >
        ☺<small>{mine ? mine.label : t('viewer.whoShort')}</small>
      </button>
      <button
        class="tbtn"
        disabled={!mine}
        onclick={() => (sheetOpen = true)}
        data-testid="viewer-sheet"
        aria-label={t('project.mySheet')}
      >
        ▤<small>{t('project.mySheet')}</small>
      </button>
      <button
        class="tbtn"
        class:sel={view3d}
        aria-pressed={view3d}
        onclick={() => (view3d = !view3d)}
        data-testid="open-3d"
        aria-label={t('view3d.toggle')}
      >
        ◈<small>3D</small>
      </button>
      <button
        class="tbtn"
        class:sel={musicOn}
        onclick={() => fileInput?.click()}
        data-testid="viewer-music"
        aria-label={t('viewer.music')}
      >
        ♪<small>{t('tool.music')}</small>
      </button>
      <button class="tbtn" onclick={fit} data-testid="viewer-fit" aria-label={t('editor.fit')}>
        ⤢<small>{t('editor.fit')}</small>
      </button>
      <button
        class="tbtn"
        disabled={saving || !show}
        onclick={saveCopy}
        data-testid="viewer-save"
        aria-label={t('viewer.save')}
      >
        ⤓<small>{t('viewer.saveShort')}</small>
      </button>
    </div>
    <input
      type="file"
      accept={AUDIO_ACCEPT}
      hidden
      bind:this={fileInput}
      onchange={(e) => {
        void loadMusic(e.currentTarget.files?.[0]);
        e.currentTarget.value = '';
      }}
      data-testid="viewer-music-input"
    />
    {#if musicNote}
      <p class="note" role="status" data-testid="viewer-music-note">
        {musicNote}
        {#if musicOn}<button class="link" onclick={unloadMusic}>{t('viewer.music.remove')}</button>{/if}
      </p>
    {:else if show?.audioHint && !musicOn && !showId}
      <p class="note muted" data-testid="viewer-music-hint">
        {t('viewer.music.hint', { name: show.audioHint.name })}
      </p>
    {/if}

    {#if show?.simplified && show.simplified.total > 1}
      <p class="note muted" data-testid="viewer-simplified">
        {t('viewer.simplified', { shown: show.simplified.shown, total: show.simplified.total })}
      </p>
    {/if}

    <div class="timearea">
      {#if store}<Transport
          {store}
          wide={false}
          ontoggle={togglePlay}
          onclickprime={() => void metronome.prime()}
        />{/if}
    </div>
  {/if}
</section>

{#if asking && show}
  <div
    class="backdrop"
    role="dialog"
    aria-modal="true"
    aria-label={t('viewer.who')}
    tabindex="-1"
    use:focusTrap
  >
    <div class="dialog card" data-testid="viewer-who-dialog">
      <h2>{t('viewer.who')}</h2>
      <p class="muted">{t('viewer.whoText')}</p>
      <select bind:value={pick} aria-label={t('viewer.who')} data-testid="viewer-who-select">
        {#each show.project.performers as p (p.id)}<option value={p.id}>{performerTitle(p)}</option>{/each}
      </select>
      <div class="actions">
        <button
          class="btn"
          onclick={() => {
            setMe('');
            asking = false;
          }}
          data-testid="viewer-who-skip"
        >
          {t('viewer.justWatch')}
        </button>
        <button
          class="btn primary"
          onclick={() => {
            setMe(pick);
            asking = false;
          }}
          data-testid="viewer-who-ok"
        >
          {t('viewer.thatsMe')}
        </button>
      </div>
    </div>
  </div>
{/if}

{#if sheetOpen && show}
  <div class="sheetwrap" data-testid="viewer-sheet-wrap">
    {#await import('./Sheet.svelte') then { default: Sheet }}
      <Sheet id="shared" shared={show.project} performer={me} onback={() => (sheetOpen = false)} />
    {/await}
  </div>
{/if}

<style>
  .viewer {
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: auto minmax(0, 1fr) auto auto auto auto;
  }
  header {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 8px;
    background: var(--surface);
    border-bottom: 1px solid var(--line);
    min-width: 0;
  }
  h1 {
    flex: 1;
    min-width: 0;
    font-size: 1.05rem;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .lang {
    min-width: 44px;
    min-height: 44px;
    padding: 0 10px;
    font-weight: 700;
  }
  .badge {
    border: 1px solid var(--line);
    border-radius: 999px;
    padding: 4px 10px;
    font-size: 0.78rem;
    color: var(--muted);
    white-space: nowrap;
  }
  .canvas-box {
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
  .who-chip {
    position: absolute;
    left: 8px;
    top: 8px;
    padding: 6px 12px;
    display: flex;
    align-items: center;
    gap: 8px;
    font-weight: 700;
    pointer-events: none;
  }
  .dot {
    width: 14px;
    height: 14px;
    border-radius: 50%;
    border: 2px solid var(--text);
  }
  .tools {
    display: flex;
    gap: 2px;
    padding: 4px 6px;
    background: var(--surface);
    border-top: 1px solid var(--line);
    overflow: auto;
    scrollbar-width: none;
  }
  .tools :global(.tbtn) {
    flex: 1 0 auto;
    min-width: 56px;
  }
  .note {
    margin: 0;
    padding: 6px 12px;
    background: var(--surface);
    font-size: 0.88rem;
  }
  .link {
    background: none;
    border: 0;
    color: var(--gold-text);
    text-decoration: underline;
    min-height: 44px;
    padding: 0 8px;
  }
  .fail {
    margin: 24px 16px;
    padding: 20px;
    display: grid;
    gap: 12px;
    justify-items: start;
  }
  .backdrop {
    position: fixed;
    inset: 0;
    background: #000a;
    display: grid;
    place-items: end center;
    z-index: 40;
  }
  .dialog {
    width: min(460px, 100%);
    padding: 20px;
    display: grid;
    gap: 12px;
    border-radius: 24px 24px 0 0;
  }
  @media (min-width: 600px) {
    .backdrop {
      place-items: center;
    }
    .dialog {
      border-radius: 24px;
    }
  }
  .dialog select {
    min-height: 48px;
    border-radius: 12px;
    border: 1px solid var(--line);
    background: var(--bg);
    padding: 0 12px;
  }
  .actions {
    display: flex;
    gap: 8px;
    justify-content: flex-end;
    flex-wrap: wrap;
  }
  .sheetwrap {
    position: fixed;
    inset: 0;
    z-index: 30;
    background: var(--bg);
    overflow: auto;
  }
</style>
