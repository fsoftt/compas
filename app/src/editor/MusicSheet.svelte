<script lang="ts">
  import type { EditorStore } from '../lib/editorState.svelte';
  import type { MusicController } from '../lib/musicController.svelte';
  import type { AudioEngine } from '../lib/audioEngine';
  import { AUDIO_ACCEPT, formatBytes, formatDuration } from '../lib/audioFile';
  import { bpmFromTaps, MAX_BPM, MIN_BPM } from '../lib/tempo';
  import { t } from '../lib/settings.svelte';
  import Waveform from './Waveform.svelte';
  import BandPieces from './BandPieces.svelte';

  let {
    store,
    ctl,
    engine,
    wide,
  }: { store: EditorStore; ctl: MusicController; engine: AudioEngine; wide: boolean } = $props();

  let fileInput = $state<HTMLInputElement>();
  // a short phone in landscape: a smaller waveform leaves room for the controls under it
  let shortScreen = $state(false);
  $effect(() => {
    const mq = matchMedia('(max-height: 520px)');
    shortScreen = mq.matches;
    const on = () => (shortScreen = mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  });
  let tab = $state<'audio' | 'tempo' | 'settings'>('audio');
  let confirmRemove = $state(false);
  const m = $derived(store.music);
  const audio = $derived(m.audio);
  const tempo = $derived(store.tempo);
  const measure = $derived(store.currentMeasure());
  const seg = $derived(tempo.segments[tempo.segmentAtMeasure(measure)]);

  // tap tempo
  let taps = $state<number[]>([]);
  const tapResult = $derived(bpmFromTaps(taps));
  function tap() {
    const now = performance.now();
    const last = taps[taps.length - 1];
    taps = last !== undefined && now - last > 2500 ? [now] : [...taps, now].slice(-16);
  }

  // new tempo / meter change
  let chMeasure = $state(5);
  let chBpm = $state(120);
  let chBeats = $state(4);

  function pickFile(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const f = input.files?.[0];
    input.value = '';
    if (f) void ctl.pick(f);
  }

  /** The audio position being heard now (smoothed while playing, the media clock when paused). */
  function heardSec(): number {
    if (store.playing && engine.running)
      return Math.max(0, engine.smoother.now(performance.now(), store.speed) - engine.latency());
    return engine.rawTime();
  }
  function markDownbeat() {
    store.setOffset(heardSec());
  }

  const num = (v: string, lo: number, hi: number, fallback: number) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
  };
  const fmtSeg = (s: { bpm: number; beatsPerMeasure: number; beatUnit?: number }) =>
    `${s.bpm} BPM · ${s.beatsPerMeasure}/${s.beatUnit ?? 4}`;
</script>

<div class="stack music" data-testid="music-sheet">
  <h2>{t('sheet.music')}</h2>

  {#if !wide && store.peaks}
    <div class="wavewrap" data-testid="wave-sticky">
      <Waveform {store} peaks={store.peaks} height={shortScreen ? 64 : 90} />
    </div>
  {/if}
  <div class="tabs" role="tablist" aria-label={t('sheet.music')}>
    {#each ['audio', 'tempo', 'settings'] as const as k (k)}
      <button
        role="tab"
        id={`music-tab-${k}`}
        aria-selected={tab === k}
        aria-controls="music-panel"
        class:sel={tab === k}
        onclick={() => (tab = k)}
        data-testid={`music-tab-${k}`}
      >
        {t(`music.tab.${k}`)}
      </button>
    {/each}
  </div>
  <div class="panel" id="music-panel" role="tabpanel" aria-labelledby={`music-tab-${tab}`}>
    {#if tab === 'audio'}
      <section class="blk" data-testid="music-audio">
        <h3>{t('music.audio')}</h3>
        <input
          bind:this={fileInput}
          type="file"
          accept={AUDIO_ACCEPT}
          class="hidden"
          onchange={pickFile}
          data-testid="music-file"
        />
        {#if audio}
          <div class="info" data-testid="music-info">
            <b data-testid="music-name">{audio.name}</b>
            <span data-testid="music-duration">{formatDuration(audio.duration)}</span>
            <span data-testid="music-size">{formatBytes(audio.size)}</span>
          </div>
        {:else}
          <p class="muted">{t('music.none')}</p>
        {/if}
        <div class="btns">
          <button class="btn" disabled={ctl.busy} onclick={() => fileInput?.click()} data-testid="music-load">
            {audio ? t('music.replace') : t('music.load')}
          </button>
          {#if audio}
            {#if confirmRemove}
              <button
                class="btn danger"
                onclick={() => {
                  confirmRemove = false;
                  void ctl.remove();
                }}
                data-testid="music-remove-confirm"
              >
                {t('music.removeConfirm')}
              </button>
            {:else}
              <button class="btn" onclick={() => (confirmRemove = true)} data-testid="music-remove">
                {t('music.remove')}
              </button>
            {/if}
          {/if}
        </div>
        {#if ctl.busy}<p class="muted" role="status" data-testid="music-busy">{t('music.analyzing')}</p>{/if}
        {#if ctl.error}
          <p class="err" role="alert" data-testid="music-error">{t(`music.err.${ctl.error}`)}</p>
        {/if}
        {#if ctl.large}<p class="warn" data-testid="music-large">{t('music.large')}</p>{/if}
        <p class="muted small">{t('music.private')}</p>
        <BandPieces {store} {ctl} />
      </section>

      {#if audio}
        <section class="blk musicoff" data-testid="music-offset" aria-label={t('music.offset')}>
          <div class="row">
            <button
              class="btn icon"
              aria-label="−10 ms"
              onclick={() => store.nudgeOffset(-10)}
              data-testid="offset-minus"
            >
              −
            </button>
            <output data-testid="offset-readout">{m.offset.toFixed(3)} s</output>
            <button
              class="btn icon"
              aria-label="+10 ms"
              onclick={() => store.nudgeOffset(10)}
              data-testid="offset-plus"
            >
              +
            </button>
            <button class="btn" onclick={markDownbeat} data-testid="music-mark">{t('music.mark')}</button>
          </div>
        </section>
      {/if}
    {:else if tab === 'tempo'}
      <section class="blk" data-testid="music-tempo" aria-label={t('music.tempoMap')}>
        <div class="row">
          <label class="field">
            <span>{t('anim.tempo')}</span>
            <input
              type="number"
              inputmode="decimal"
              min={MIN_BPM}
              max={MAX_BPM}
              step="0.1"
              value={seg.bpm}
              onchange={(e) => store.setBpm(num(e.currentTarget.value, MIN_BPM, MAX_BPM, seg.bpm))}
              data-testid="music-bpm"
            />
          </label>
          <label class="field">
            <span>{t('music.beatsPerMeasure')}</span>
            <input
              type="number"
              inputmode="numeric"
              min="1"
              max="32"
              value={seg.beatsPerMeasure}
              onchange={(e) =>
                store.setChange(seg.startMeasure, {
                  beatsPerMeasure: Math.round(num(e.currentTarget.value, 1, 32, seg.beatsPerMeasure)),
                })}
              data-testid="music-beats"
            />
          </label>
        </div>
        <p class="muted small">{t('music.segmentHere', { m: seg.startMeasure })}</p>

        <div class="field">
          <span>{t('music.countUnit')}</span>
          <div class="seg">
            <button
              class:sel={m.countUnit === 1}
              aria-pressed={m.countUnit === 1}
              onclick={() => store.setCountUnit(1)}
              data-testid="count-unit-1"
            >
              {t('music.count.beat')}
            </button>
            <button
              class:sel={m.countUnit === 0.5}
              aria-pressed={m.countUnit === 0.5}
              onclick={() => store.setCountUnit(0.5)}
              data-testid="count-unit-half"
            >
              {t('music.count.half')}
            </button>
          </div>
        </div>

        <div class="tap tap1">
          <button class="btn tapbtn" onclick={tap} data-testid="music-tap">{t('music.tap')}</button>
          <div class="tapout" aria-live="polite" data-testid="music-tap-result">
            {#if tapResult}
              <b>{tapResult.bpm} BPM</b> <span class="muted">({tapResult.taps})</span>
            {:else}
              <span class="muted">{t('music.tapHint', { n: Math.max(0, 4 - taps.length) })}</span>
            {/if}
          </div>
          <button
            class="btn"
            disabled={!tapResult}
            onclick={() => {
              if (tapResult) store.setBpm(tapResult.bpm);
              taps = [];
            }}
            data-testid="music-tap-apply"
          >
            {t('music.apply')}
          </button>
        </div>

        {#if audio}
          <div class="tap">
            <button
              class="btn"
              disabled={ctl.suggesting}
              onclick={() => void ctl.suggest()}
              data-testid="music-suggest"
            >
              {t('music.suggest')}
            </button>
            <div class="tapout" aria-live="polite" data-testid="music-suggestion">
              {#if ctl.suggesting}
                <span class="muted">{t('music.analyzing')}</span>
              {:else if ctl.suggestion}
                <b>{ctl.suggestion.bpm} BPM</b>
                <span class="muted">{t('music.suggestNote')}</span>
              {:else if ctl.suggestion === null}
                <span class="muted">{t('music.suggestNone')}</span>
              {/if}
            </div>
            {#if ctl.suggestion}
              <button
                class="btn"
                onclick={() => ctl.suggestion && store.setBpm(ctl.suggestion.bpm)}
                data-testid="music-suggest-apply"
              >
                {t('music.apply')}
              </button>
            {/if}
          </div>
        {/if}
      </section>

      <section class="blk" data-testid="music-changes">
        <h3>{t('music.changes')}</h3>
        <ul class="segs">
          {#each tempo.segments as s (s.startMeasure)}
            <li data-testid="segment">
              <span>{t('music.fromMeasure', { m: s.startMeasure })} · {fmtSeg(s)}</span>
              {#if s.startMeasure > 1}
                <button
                  class="btn icon"
                  aria-label={t('music.removeChange')}
                  title={t('music.removeChange')}
                  onclick={() => store.removeChange(s.startMeasure)}
                  data-testid="segment-remove"
                >
                  ×
                </button>
              {/if}
            </li>
          {/each}
        </ul>
        <div class="row">
          <label class="field">
            <span>{t('music.atMeasure')}</span>
            <input
              type="number"
              inputmode="numeric"
              min="2"
              bind:value={chMeasure}
              data-testid="change-measure"
            />
          </label>
          <label class="field">
            <span>BPM</span>
            <input
              type="number"
              inputmode="decimal"
              min={MIN_BPM}
              max={MAX_BPM}
              bind:value={chBpm}
              data-testid="change-bpm"
            />
          </label>
          <label class="field">
            <span>{t('music.beatsPerMeasure')}</span>
            <input
              type="number"
              inputmode="numeric"
              min="1"
              max="32"
              bind:value={chBeats}
              data-testid="change-beats"
            />
          </label>
          <button
            class="btn"
            disabled={!(chMeasure >= 2)}
            onclick={() =>
              store.setChange(chMeasure, {
                bpm: num(String(chBpm), MIN_BPM, MAX_BPM, 120),
                beatsPerMeasure: Math.round(chBeats),
              })}
            data-testid="music-add-change"
          >
            {t('music.addChange')}
          </button>
        </div>
      </section>
    {:else}
      <section class="blk">
        <h3>{t('music.volume')}</h3>
        {#if audio}
          <label class="field">
            <span>{t('music.volMusic')}</span>
            <input
              type="range"
              min="0"
              max="1"
              step="0.05"
              bind:value={store.musicVolume}
              data-testid="vol-music-sheet"
            />
          </label>
        {/if}
        <label class="field">
          <span>{t('music.volClick')}</span>
          <input
            type="range"
            min="0"
            max="1"
            step="0.05"
            bind:value={store.clickVolume}
            data-testid="vol-click-sheet"
          />
        </label>
      </section>
      <section class="blk" data-testid="music-intro">
        <label class="check">
          <input
            type="checkbox"
            checked={!!m.playIntro}
            onchange={(e) => store.setPlayIntro(e.currentTarget.checked)}
            data-testid="play-intro"
          />
          <span>{t('music.playIntro')}</span>
        </label>
        <p class="muted small">{t('music.playIntroHelp')}</p>
      </section>
    {/if}
  </div>
</div>

<style>
  .blk {
    display: grid;
    gap: 8px;
    padding-top: 6px;
    border-top: 1px solid var(--line);
  }
  .blk h3 {
    font-size: 0.95rem;
  }
  /* the waveform stays in view while the controls below it scroll (mark the first beat while it plays) */
  .wavewrap {
    position: sticky;
    top: -14px;
    z-index: 2;
    margin: 0 -14px;
    padding: 8px 14px 6px;
    background: var(--surface);
  }
  .panel {
    display: grid;
    gap: 8px;
  }
  .panel :global(.musicoff) {
    order: -1;
  }
  .tap1 {
    order: -1;
  }
  .blk h3 {
    order: -2;
  }
  .tabs {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 6px;
  }
  .tabs button {
    min-height: 44px;
    border-radius: 10px;
    border: 2px solid var(--line);
    background: var(--bg);
    font-weight: 600;
  }
  .tabs button.sel {
    border-color: var(--gold);
    color: var(--gold-text);
  }
  .hidden {
    display: none;
  }
  .info {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 12px;
    align-items: baseline;
  }
  .info b {
    overflow-wrap: anywhere;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: end;
  }
  .row .field {
    flex: 1 1 90px;
  }
  .small {
    font-size: 0.8rem;
  }
  .err {
    color: var(--danger-text);
  }
  .warn {
    color: var(--gold-text);
  }
  .tap {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
  }
  .tapbtn {
    min-width: 140px;
    min-height: 56px;
    font-weight: 700;
  }
  .tapout {
    flex: 1 1 120px;
  }
  .segs {
    list-style: none;
    padding: 0;
    margin: 0;
    display: grid;
    gap: 4px;
  }
  .segs li {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-height: 44px;
  }
  output {
    min-width: 80px;
    text-align: center;
    font-variant-numeric: tabular-nums;
    font-weight: 700;
  }
  input[type='range'] {
    width: 100%;
    min-height: 44px;
  }
</style>
