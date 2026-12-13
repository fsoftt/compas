<script lang="ts">
  import type { EditorStore } from '../lib/editorState.svelte';
  import { formatPosition, setAt } from '../lib/animation';
  import { MAX_TEMPO, MIN_TEMPO, SPEEDS } from '../lib/player';
  import { t } from '../lib/settings.svelte';
  import { MUSIC_MAX_RATE, MUSIC_MIN_RATE } from '../lib/audioEngine';
  import Waveform from './Waveform.svelte';

  let {
    store,
    ontoggle,
    onclickprime,
    wide = false,
  }: { store: EditorStore; ontoggle: () => void; onclickprime: () => void; wide?: boolean } = $props();

  let optsOpen = $state(false);
  let rail = $state<HTMLDivElement>();
  let railW = $state(0);
  let dragging = false;

  const tl = $derived(store.tl);
  const total = $derived(tl.total);
  const at = $derived(setAt(tl, store.time));
  const readout = $derived(formatPosition(at, tl, store.project.sets[at.setIndex]?.name ?? '', t));
  const tempoSeg = $derived(store.tempo.segments[store.tempo.segmentAtMeasure(store.currentMeasure())]);
  /** Measure numbers along the rail, spaced so they never touch. */
  const mticks = $derived.by(() => {
    const tm = store.tempo;
    if (total <= 0 || railW <= 0) return [];
    const m0 = Math.max(1, Math.ceil(tm.measureAtBeat(tm.countToBeat(0)) - 1e-9));
    const m1 = Math.floor(tm.measureAtBeat(tm.countToBeat(total)) + 1e-9);
    if (m1 < m0) return [];
    let step = 1;
    while ((railW / (m1 - m0 + 1)) * step < 30 && step < 4096) step *= 2;
    const out: { m: number; f: number }[] = [];
    for (let m = m0; m <= m1; m++) {
      if ((m - 1) % step !== 0) continue;
      out.push({ m, f: tm.countAtMeasure(m) / total });
    }
    return out;
  });
  const frac = (c: number) => (total > 0 ? c / total : 0);
  const pxPerCount = $derived(total > 0 ? railW / total : 0);

  /** Marker labels that have room: each one is shown only when the previous shown label is far enough left. */
  const labels = $derived.by(() => {
    const out: { i: number; name: string; w: number; end: boolean }[] = [];
    let lastX = -Infinity;
    store.project.sets.forEach((s, i) => {
      const x = tl.arrive[i] * pxPerCount;
      if (x - lastX >= 34 || i === 0) {
        out.push({ i, name: s.name, w: 0, end: false });
        lastX = x;
      }
    });
    // width of a label = distance to the next shown label (capped)
    out.forEach((l, k) => {
      const next = out[k + 1];
      const x = tl.arrive[l.i] * pxPerCount;
      const end = next ? tl.arrive[next.i] * pxPerCount : railW + 14;
      // the last label would be cut off by the screen edge: right-align it to its marker instead
      l.end = !next && railW - x < 48 && k > 0;
      l.w = l.end
        ? Math.max(20, Math.min(120, x - tl.arrive[out[k - 1].i] * pxPerCount - 4))
        : Math.max(20, Math.min(120, end - x - 4));
    });
    return out;
  });

  function seekFromPointer(e: PointerEvent) {
    if (!rail || total <= 0) return;
    const r = rail.getBoundingClientRect();
    const f = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    let c = f * total;
    // magnet to a set when within ~8 px
    for (const a of tl.arrive) if (Math.abs(a - c) * pxPerCount <= 8) c = a;
    store.scrubTo(c);
  }
  function down(e: PointerEvent) {
    if (total <= 0) return;
    e.preventDefault();
    dragging = true;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    seekFromPointer(e);
  }
  function move(e: PointerEvent) {
    if (dragging) seekFromPointer(e);
  }
  function up() {
    dragging = false;
  }
  function key(e: KeyboardEvent) {
    const k = e.key;
    if (k === 'ArrowLeft' || k === 'ArrowDown') store.prevCount();
    else if (k === 'ArrowRight' || k === 'ArrowUp') store.nextCount();
    else if (k === 'Home') store.scrubTo(0);
    else if (k === 'End') store.scrubTo(total);
    else return;
    e.preventDefault();
    e.stopPropagation();
  }

  function setTempo(v: string) {
    const n = Math.round(Number(v) * 10) / 10;
    if (Number.isFinite(n)) store.setBpm(Math.min(MAX_TEMPO, Math.max(MIN_TEMPO, n)));
  }
</script>

<div class="transport" data-testid="transport" aria-label={t('anim.transport')} role="group">
  <div class="tr-row">
    <button
      class="tr-btn"
      aria-label={t('anim.prevSet')}
      title={t('anim.prevSet')}
      onclick={() => store.gotoPrevSet()}
      disabled={total <= 0}
      data-testid="prev-set"
    >
      ⏮
    </button>
    <button
      class="tr-btn"
      aria-label={t('anim.prevCount')}
      title={t('anim.prevCount') + ' (←)'}
      onclick={() => store.prevCount()}
      disabled={total <= 0}
      data-testid="prev-count"
    >
      ◀
    </button>
    <button
      class="tr-btn play"
      aria-label={store.playing ? t('anim.pause') : t('anim.play')}
      title={(store.playing ? t('anim.pause') : t('anim.play')) + ' (Space)'}
      aria-pressed={store.playing}
      onclick={ontoggle}
      disabled={total <= 0}
      data-testid="play"
    >
      {store.playing ? '⏸' : '▶'}
    </button>
    <button
      class="tr-btn"
      aria-label={t('anim.nextCount')}
      title={t('anim.nextCount') + ' (→)'}
      onclick={() => store.nextCount()}
      disabled={total <= 0}
      data-testid="next-count"
    >
      ▶
    </button>
    <button
      class="tr-btn"
      aria-label={t('anim.nextSet')}
      title={t('anim.nextSet')}
      onclick={() => store.gotoNextSet()}
      disabled={total <= 0}
      data-testid="next-set"
    >
      ⏭
    </button>
    <div class="readout" data-testid="anim-readout" aria-live="off">{readout}</div>
    <button
      class="tr-btn opts-toggle"
      class:sel={optsOpen}
      aria-label={t('anim.options')}
      title={t('anim.options')}
      aria-expanded={optsOpen}
      onclick={() => (optsOpen = !optsOpen)}
      data-testid="anim-options"
    >
      ⚙
    </button>
  </div>

  {#if wide && store.peaks}
    <div class="wavestrip" data-testid="wave-strip">
      <Waveform {store} peaks={store.peaks} height={96} />
    </div>
  {/if}

  <div
    class="scrub"
    class:off={total <= 0}
    role="slider"
    tabindex={total > 0 ? 0 : -1}
    aria-label={t('anim.timeline')}
    aria-valuemin={0}
    aria-valuemax={total}
    aria-valuenow={Math.round(store.time * 10) / 10}
    aria-valuetext={readout}
    onpointerdown={down}
    onpointermove={move}
    onpointerup={up}
    onpointercancel={up}
    onkeydown={key}
    data-testid="scrubber"
  >
    <div class="rail" bind:this={rail} bind:clientWidth={railW}>
      <div class="bar"></div>
      {#each mticks as k (k.m)}
        <span class="mnum" style:left="{k.f * 100}%" data-testid="measure-num">{k.m}</span>
      {/each}
      <div class="fill" style:width="{frac(store.time) * 100}%"></div>
      {#each store.project.sets as s, i (s.id)}
        {#if tl.hold[i] > 0}
          <div
            class="holdband"
            style:left="{frac(tl.arrive[i]) * 100}%"
            style:width="{frac(tl.hold[i]) * 100}%"
            data-testid="hold-band"
          ></div>
        {/if}
        <div
          class="mark"
          class:cur={i === store.curSet}
          style:left="{frac(tl.arrive[i]) * 100}%"
          data-testid="set-marker"
          title={s.name}
        ></div>
      {/each}
      {#each labels as l (l.i)}
        <span
          class="mlabel"
          class:cur={l.i === store.curSet}
          class:end={l.end}
          style:left="{frac(tl.arrive[l.i]) * 100}%"
          style:max-width="{l.w}px"
          data-testid="set-label"
        >
          {l.name}
        </span>
      {/each}
      <div class="thumb" style:left="{frac(store.time) * 100}%"></div>
    </div>
  </div>

  <div class="opts" class:open={optsOpen} data-testid="anim-opts">
    <label class="field">
      <span>{t('anim.tempo')}</span>
      <input
        type="number"
        min={MIN_TEMPO}
        max={MAX_TEMPO}
        value={tempoSeg.bpm}
        onchange={(e) => setTempo(e.currentTarget.value)}
        data-testid="tempo"
      />
    </label>
    <label class="field">
      <span>{t('anim.speed')}</span>
      <select
        value={store.speed}
        onchange={(e) => (store.speed = Number(e.currentTarget.value))}
        data-testid="speed"
      >
        {#each SPEEDS as s (s)}
          <option value={s} disabled={store.audioReady && (s < MUSIC_MIN_RATE || s > MUSIC_MAX_RATE)}>
            {s}×
          </option>
        {/each}
      </select>
    </label>
    <label class="check">
      <input type="checkbox" bind:checked={store.loop} data-testid="loop" />
      <span>{t('anim.loop')}</span>
    </label>
    <label class="check">
      <input type="checkbox" bind:checked={store.trails} data-testid="trails" />
      <span>{t('anim.trails')}</span>
    </label>
    <label class="check">
      <input
        type="checkbox"
        bind:checked={store.metronome}
        onchange={() => store.metronome && onclickprime()}
        data-testid="metronome"
      />
      <span>{t('anim.metronome')}</span>
    </label>
    <label class="field">
      <span>{t('music.volClick')}</span>
      <input
        type="range"
        min="0"
        max="1"
        step="0.05"
        bind:value={store.clickVolume}
        data-testid="vol-click"
      />
    </label>
    {#if store.audioReady}
      <label class="field">
        <span>{t('music.volMusic')}</span>
        <input
          type="range"
          min="0"
          max="1"
          step="0.05"
          bind:value={store.musicVolume}
          data-testid="vol-music"
        />
      </label>
    {/if}
    <div class="field easing">
      <span>{t('anim.easing')}</span>
      <div class="seg">
        {#each ['none', 'ease'] as const as e (e)}
          <button
            class:sel={store.project.settings.easing === e}
            aria-pressed={store.project.settings.easing === e}
            onclick={() => store.setSetting('easing', e)}
            data-testid={`easing-${e}`}
          >
            {t(`anim.easing.${e}`)}
          </button>
        {/each}
      </div>
    </div>
  </div>
</div>
