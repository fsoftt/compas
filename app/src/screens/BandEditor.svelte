<script lang="ts">
  import { bandStore } from '../lib/storage';
  import { deletePieceAndAudio, loadAudio, releaseAudio } from '../lib/audioStore';
  import {
    MAX_BAND_TOTAL,
    bandTotal,
    entrySection,
    growToMembers,
    parseNames,
    type Band,
    type BandPiece,
  } from '../lib/bands';
  import { pieceFromFile, replacePieceAudio, type PieceError } from '../lib/bandPieces';
  import { makeNameOf } from '../lib/bandUi';
  import { INSTRUMENT_PRESETS } from '../lib/presets';
  import { AUDIO_ACCEPT, formatDuration } from '../lib/audioFile';
  import { bpmFromTaps, MAX_BPM, MIN_BPM } from '../lib/tempo';
  import { t } from '../lib/settings.svelte';
  import { go } from '../lib/router.svelte';
  import { focusTrap } from '../lib/focusTrap';
  import { onDestroy } from 'svelte';

  let { id }: { id: string } = $props();

  let band = $state<Band | null>(null);
  let missing = $state(false);
  let addInstrument = $state('');
  let namesText = $state('');
  let namesFor = $state('');
  let pieceError = $state<PieceError | ''>('');
  let pieceBusy = $state(false);
  // tap tempo (one piece at a time)
  let tapPiece = $state('');
  let taps = $state<number[]>([]);
  const tapResult = $derived(bpmFromTaps(taps));
  function tap(pid: string) {
    const now = performance.now();
    const last = taps[taps.length - 1];
    taps = tapPiece !== pid || (last !== undefined && now - last > 2500) ? [now] : [...taps, now].slice(-16);
    tapPiece = pid;
  }
  let confirmPiece = $state<BandPiece | null>(null);
  let playing = $state<string | null>(null);
  let newPieceInput = $state<HTMLInputElement>();
  let replaceInput = $state<HTMLInputElement>();
  let replaceFor = '';
  const nameOf = $derived(makeNameOf(t));

  // saves run one after the other so a slow write never overwrites a newer one
  let chain: Promise<unknown> = Promise.resolve();
  let latest: Band | null = null;
  function save(next: Band) {
    band = next;
    latest = next;
    chain = chain.then(() => bandStore.put(next)).catch(() => {});
    return chain;
  }
  /** Apply a change to a copy of the band and store it. */
  const edit = (fn: (b: Band) => void) => {
    if (!band) return Promise.resolve();
    const b = structuredClone($state.snapshot(band)) as Band;
    fn(b);
    return save(b);
  };

  // svelte-ignore state_referenced_locally
  void bandStore.get(id).then((b) => {
    if (b) band = b;
    else missing = true;
  });

  const total = $derived(band ? bandTotal(band) : 0);
  const usedIds = $derived(new Set(band?.entries.map((e) => e.instrument)));
  const free = $derived(INSTRUMENT_PRESETS.filter((p) => !usedIds.has(p.id)));
  $effect(() => {
    if (!addInstrument || usedIds.has(addInstrument)) addInstrument = free[0]?.id ?? '';
  });
  $effect(() => {
    if (band && !band.entries.some((e) => e.instrument === namesFor))
      namesFor = band.entries[0]?.instrument ?? '';
  });

  function setCount(instrument: string, delta: number) {
    void edit((b) => {
      const e = b.entries.find((x) => x.instrument === instrument);
      if (!e) return;
      const others = bandTotal(b) - e.count;
      e.count = Math.max(0, Math.min(MAX_BAND_TOTAL - others, e.count + delta));
    });
  }
  function typeCount(instrument: string, v: string) {
    const n = Math.round(Number(v));
    if (!Number.isFinite(n)) return;
    void edit((b) => {
      const e = b.entries.find((x) => x.instrument === instrument);
      if (!e) return;
      e.count = Math.max(0, Math.min(MAX_BAND_TOTAL - (bandTotal(b) - e.count), n));
    });
  }
  function addEntry() {
    if (!addInstrument) return;
    const ins = addInstrument;
    void edit((b) => {
      if (bandTotal(b) >= MAX_BAND_TOTAL) return;
      b.entries.push({ instrument: ins, count: 1 });
    });
  }
  function removeEntry(instrument: string) {
    void edit((b) => {
      b.entries = b.entries.filter((e) => e.instrument !== instrument);
      b.members = b.members?.filter((m) => m.instrument !== instrument);
    });
  }
  const label = (instrument: string) => {
    const e = band?.entries.find((x) => x.instrument === instrument);
    return e?.sectionName || nameOf(instrument);
  };

  function assignNames() {
    const names = parseNames(namesText);
    if (!names.length || !namesFor) return;
    void edit((b) => {
      const rest = (b.members ?? []).filter((m) => m.instrument !== namesFor);
      b.members = [...rest, ...names.map((name) => ({ name, instrument: namesFor }))];
      const g = growToMembers(b);
      b.entries = g.entries;
      // never past the cap: shrink the last entries back
      let over = bandTotal(b) - MAX_BAND_TOTAL;
      for (let i = b.entries.length - 1; over > 0 && i >= 0; i--) {
        const cut = Math.min(over, b.entries[i].count);
        b.entries[i].count -= cut;
        over -= cut;
      }
    });
    namesText = '';
  }
  function removeMember(instrument: string, index: number) {
    void edit((b) => {
      let k = -1;
      b.members = (b.members ?? []).filter((m) => {
        if (m.instrument !== instrument) return true;
        k++;
        return k !== index;
      });
    });
  }

  // ---- pieces --------------------------------------------------------------------------------
  async function addPiece(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const f = input.files?.[0];
    input.value = '';
    if (!f || !band) return;
    pieceError = '';
    pieceBusy = true;
    try {
      const p = await pieceFromFile(band.id, f);
      if ('error' in p) pieceError = p.error;
      else await edit((b) => void (b.pieces = [...(b.pieces ?? []), p]));
    } finally {
      pieceBusy = false;
    }
  }
  async function replaceAudio(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const f = input.files?.[0];
    input.value = '';
    if (!f || !band || !replaceFor) return;
    pieceError = '';
    pieceBusy = true;
    try {
      stop();
      const r = await replacePieceAudio($state.snapshot(band) as Band, replaceFor, f);
      if ('error' in r) pieceError = r.error;
      else {
        await save(r.band);
        await releaseAudio(r.old);
      }
    } finally {
      pieceBusy = false;
    }
  }
  function setPiece(pid: string, fn: (p: BandPiece) => void) {
    void edit((b) => {
      const p = b.pieces?.find((x) => x.id === pid);
      if (p) fn(p);
    });
  }
  function seg0(p: BandPiece) {
    return p.music.segments[0];
  }
  const numIn = (v: string, lo: number, hi: number) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : undefined;
  };
  async function removePiece() {
    const p = confirmPiece;
    confirmPiece = null;
    if (!p || !band) return;
    stop();
    await chain;
    const next = await deletePieceAndAudio(band.id, p.id);
    if (next) band = next;
  }

  // preview player
  let audioEl: HTMLAudioElement | null = null;
  let url = '';
  function stop() {
    audioEl?.pause();
    audioEl = null;
    if (url) URL.revokeObjectURL(url);
    url = '';
    playing = null;
  }
  async function play(p: BandPiece) {
    if (playing === p.id) return stop();
    stop();
    if (!p.audioId) return;
    const blob = await loadAudio(p.audioId);
    if (!blob) return;
    url = URL.createObjectURL(new Blob([blob], { type: p.audio?.type || blob.type }));
    audioEl = new Audio(url);
    audioEl.onended = stop;
    playing = p.id;
    try {
      await audioEl.play();
    } catch {
      stop();
    }
  }
  onDestroy(() => {
    stop();
    void latest;
  });
</script>

<svelte:window onkeydown={(e) => e.key === 'Escape' && (confirmPiece = null)} />

<section class="page" data-testid="band-editor">
  <header>
    <button
      class="btn icon"
      onclick={() => go('#/bands')}
      aria-label={t('band.back')}
      data-testid="band-back"
    >
      ←
    </button>
    {#if band}
      <input
        class="title"
        value={band.name}
        maxlength="80"
        aria-label={t('band.name')}
        placeholder={t('band.namePlaceholder')}
        onchange={(e) => {
          const v = e.currentTarget.value.trim();
          if (v) void edit((b) => void (b.name = v));
        }}
        data-testid="band-name"
      />
    {/if}
  </header>

  {#if missing}
    <p class="muted">{t('band.missing')}</p>
  {:else if band}
    <p class="total" data-testid="band-total">{t('band.total', { n: total })}</p>

    <h2>{t('band.instruments')}</h2>
    <ul class="entries">
      {#each band.entries as e (e.instrument)}
        {@const sec = entrySection(e, nameOf)}
        <li class="card entry" data-testid="band-entry">
          <div class="head">
            <span class="swatch" style:background={sec.color}></span>
            <strong class="iname">{label(e.instrument)}</strong>
            <button
              class="btn icon rm"
              aria-label={t('band.removeEntry', { name: label(e.instrument) })}
              onclick={() => removeEntry(e.instrument)}
              data-testid="entry-remove"
            >
              ✕
            </button>
          </div>
          <div class="stepper" role="group" aria-label={label(e.instrument)}>
            <button
              class="step"
              aria-label={t('band.dec', { name: label(e.instrument) })}
              onclick={() => setCount(e.instrument, -1)}
              disabled={e.count <= 0}
              data-testid="entry-dec"
            >
              −
            </button>
            <input
              class="count"
              type="number"
              inputmode="numeric"
              min="0"
              max={MAX_BAND_TOTAL}
              value={e.count}
              aria-label={t('perf.count')}
              onchange={(ev) => typeCount(e.instrument, ev.currentTarget.value)}
              data-testid="entry-count"
            />
            <button
              class="step"
              aria-label={t('band.inc', { name: label(e.instrument) })}
              onclick={() => setCount(e.instrument, 1)}
              disabled={total >= MAX_BAND_TOTAL}
              data-testid="entry-inc"
            >
              +
            </button>
          </div>
          <details>
            <summary>{t('band.details')}</summary>
            <div class="grid3">
              <label class="field">
                <span>{t('band.sectionName')}</span>
                <input
                  value={e.sectionName ?? ''}
                  maxlength="60"
                  placeholder={nameOf(e.instrument)}
                  onchange={(ev) => {
                    const v = ev.currentTarget.value.trim();
                    void edit((b) => {
                      const x = b.entries.find((y) => y.instrument === e.instrument);
                      if (x) {
                        if (v) x.sectionName = v;
                        else delete x.sectionName;
                      }
                    });
                  }}
                />
              </label>
              <label class="field">
                <span>{t('perf.prefix')}</span>
                <input
                  value={e.prefix ?? sec.prefix}
                  maxlength="4"
                  onchange={(ev) => {
                    const v = ev.currentTarget.value.trim();
                    void edit((b) => {
                      const x = b.entries.find((y) => y.instrument === e.instrument);
                      if (x) {
                        if (v) x.prefix = v;
                        else delete x.prefix;
                      }
                    });
                  }}
                  data-testid="entry-prefix"
                />
              </label>
              <label class="field">
                <span>{t('perf.color')}</span>
                <input
                  type="color"
                  value={sec.color}
                  onchange={(ev) => {
                    const v = ev.currentTarget.value;
                    void edit((b) => {
                      const x = b.entries.find((y) => y.instrument === e.instrument);
                      if (x) x.color = v;
                    });
                  }}
                />
              </label>
            </div>
          </details>
        </li>
      {:else}
        <li class="muted">{t('band.noEntries')}</li>
      {/each}
    </ul>

    {#if free.length}
      <div class="addrow">
        <label class="field grow">
          <span>{t('band.addInstrument')}</span>
          <select bind:value={addInstrument} data-testid="entry-add-select">
            {#each free as p (p.id)}<option value={p.id}>{t(`inst.${p.id}`)}</option>{/each}
          </select>
        </label>
        <button
          class="btn primary"
          onclick={addEntry}
          disabled={total >= MAX_BAND_TOTAL}
          data-testid="entry-add"
        >
          + {t('band.add')}
        </button>
      </div>
    {/if}
    {#if total >= MAX_BAND_TOTAL}<p class="muted">{t('band.limit', { n: MAX_BAND_TOTAL })}</p>{/if}

    <details class="card box" data-testid="band-members">
      <summary>{t('band.members')} ({band.members?.length ?? 0})</summary>
      <p class="muted">{t('band.membersHelp')}</p>
      {#if band.entries.length}
        <label class="field">
          <span>{t('perf.instrument')}</span>
          <select bind:value={namesFor} data-testid="members-for">
            {#each band.entries as e (e.instrument)}<option value={e.instrument}>
                {label(e.instrument)}
              </option>{/each}
          </select>
        </label>
        <label class="field">
          <span>{t('band.membersText')}</span>
          <textarea rows="4" bind:value={namesText} data-testid="members-text"></textarea>
        </label>
        <button
          class="btn"
          onclick={assignNames}
          disabled={!parseNames(namesText).length}
          data-testid="members-assign"
        >
          {t('band.membersAssign')}
        </button>
      {/if}
      {#each band.entries as e (e.instrument)}
        {@const list = (band.members ?? []).filter((m) => m.instrument === e.instrument)}
        {#if list.length}
          <h3>{label(e.instrument)}</h3>
          <ul class="names">
            {#each list as m, i (i)}
              <li>
                <span>{m.label ?? `${entrySection(e, nameOf).prefix}${i + 1}`} · {m.name}</span>
                <button
                  class="btn icon rm"
                  aria-label={t('band.memberRemove', { name: m.name })}
                  onclick={() => removeMember(e.instrument, i)}
                >
                  ✕
                </button>
              </li>
            {/each}
          </ul>
        {/if}
      {/each}
    </details>

    <h2>{t('band.pieces')}</h2>
    <p class="muted">{t('band.piecesHelp')}</p>
    <ul class="entries">
      {#each band.pieces ?? [] as p (p.id)}
        <li class="card piece" data-testid="piece-item">
          <input
            class="ptitle"
            value={p.title}
            maxlength="100"
            aria-label={t('band.pieceTitle')}
            onchange={(ev) => {
              const v = ev.currentTarget.value.trim();
              if (v) setPiece(p.id, (x) => void (x.title = v));
            }}
            data-testid="piece-title"
          />
          <p class="muted small">
            {#if p.audio}
              {formatDuration(p.audio.duration)} · {p.audio.name}
            {:else}
              {t('band.pieceNoAudio')}
            {/if}
            · {seg0(p).bpm} BPM · {seg0(p).beatsPerMeasure}/{seg0(p).beatUnit ?? 4}
          </p>
          <div class="btns">
            <button class="btn" onclick={() => play(p)} disabled={!p.audioId} data-testid="piece-play">
              {playing === p.id ? `■ ${t('band.pieceStop')}` : `▶ ${t('band.piecePlay')}`}
            </button>
            <button
              class="btn"
              disabled={pieceBusy}
              onclick={() => {
                replaceFor = p.id;
                replaceInput?.click();
              }}
              data-testid="piece-replace"
            >
              {t('band.pieceReplace')}
            </button>
            <button class="btn danger" onclick={() => (confirmPiece = p)} data-testid="piece-remove">
              {t('band.pieceRemove')}
            </button>
          </div>
          <details>
            <summary>{t('band.pieceTempo')}</summary>
            <div class="grid3">
              <label class="field">
                <span>{t('band.pieceBpm')}</span>
                <input
                  type="number"
                  inputmode="decimal"
                  min={MIN_BPM}
                  max={MAX_BPM}
                  value={seg0(p).bpm}
                  onchange={(ev) => {
                    const v = numIn(ev.currentTarget.value, MIN_BPM, MAX_BPM);
                    if (v)
                      setPiece(p.id, (x) => void (x.music.segments[0] = { ...x.music.segments[0], bpm: v }));
                  }}
                  data-testid="piece-bpm"
                />
              </label>
              <label class="field">
                <span>{t('band.pieceBeats')}</span>
                <input
                  type="number"
                  inputmode="numeric"
                  min="1"
                  max="32"
                  value={seg0(p).beatsPerMeasure}
                  onchange={(ev) => {
                    const v = numIn(ev.currentTarget.value, 1, 32);
                    if (v)
                      setPiece(
                        p.id,
                        (x) =>
                          void (x.music.segments[0] = {
                            ...x.music.segments[0],
                            beatsPerMeasure: Math.round(v),
                          }),
                      );
                  }}
                />
              </label>
              <label class="field">
                <span>{t('band.pieceOffset')}</span>
                <input
                  type="number"
                  inputmode="decimal"
                  min="0"
                  step="0.01"
                  value={p.music.offset}
                  onchange={(ev) => {
                    const v = numIn(ev.currentTarget.value, 0, 1e5);
                    if (v !== undefined) setPiece(p.id, (x) => void (x.music.offset = v));
                  }}
                />
              </label>
            </div>
            <div class="tap">
              <button class="btn tapbtn" onclick={() => tap(p.id)} data-testid="piece-tap">
                {t('music.tap')}
              </button>
              <div class="tapout" aria-live="polite" data-testid="piece-tap-result">
                {#if tapPiece === p.id && tapResult}
                  <b>{tapResult.bpm} BPM</b> <span class="muted">({tapResult.taps})</span>
                {:else}
                  <span class="muted">
                    {t('music.tapHint', { n: Math.max(0, 4 - (tapPiece === p.id ? taps.length : 0)) })}
                  </span>
                {/if}
              </div>
              <button
                class="btn"
                disabled={tapPiece !== p.id || !tapResult}
                onclick={() => {
                  const v = tapResult?.bpm;
                  if (v)
                    setPiece(p.id, (x) => void (x.music.segments[0] = { ...x.music.segments[0], bpm: v }));
                  taps = [];
                }}
                data-testid="piece-tap-apply"
              >
                {t('music.apply')}
              </button>
            </div>
            <p class="muted small">{t('band.pieceTempoNote')}</p>
          </details>
        </li>
      {/each}
    </ul>
    <input
      bind:this={newPieceInput}
      type="file"
      accept={AUDIO_ACCEPT}
      class="hidden"
      onchange={addPiece}
      data-testid="piece-file"
    />
    <input
      bind:this={replaceInput}
      type="file"
      accept={AUDIO_ACCEPT}
      class="hidden"
      onchange={replaceAudio}
      data-testid="piece-replace-file"
    />
    <button class="btn" disabled={pieceBusy} onclick={() => newPieceInput?.click()} data-testid="piece-add">
      + {t('band.addPiece')}
    </button>
    {#if pieceBusy}<p class="muted" role="status">{t('music.analyzing')}</p>{/if}
    {#if pieceError}<p class="err" role="alert" data-testid="piece-error">
        {t(`music.err.${pieceError}`)}
      </p>{/if}
  {/if}
</section>

{#if confirmPiece}
  <div class="backdrop" use:focusTrap={() => null}>
    <div class="dialog card" role="alertdialog" aria-modal="true" data-testid="piece-confirm">
      <p>{t('band.pieceRemoveConfirm', { title: confirmPiece.title })}</p>
      <div class="actions">
        <button class="btn" onclick={() => (confirmPiece = null)}>{t('common.cancel')}</button>
        <button class="btn danger" onclick={removePiece} data-testid="piece-confirm-delete">
          {t('common.delete')}
        </button>
      </div>
    </div>
  </div>
{/if}

<style>
  .tap {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
    margin-top: 8px;
  }
  .tapbtn {
    min-width: 140px;
    min-height: 56px;
    font-weight: 700;
  }
  .tapout {
    flex: 1 1 120px;
  }
  .page {
    padding: 16px 16px 96px;
    max-width: 760px;
    width: 100%;
    margin: 0 auto;
    display: grid;
    gap: 12px;
    align-content: start;
  }
  header {
    display: flex;
    gap: 10px;
    align-items: center;
  }
  .title {
    flex: 1;
    min-width: 0;
    min-height: 48px;
    font-size: 1.25rem;
    font-weight: 700;
    border-radius: 12px;
    border: 1px solid var(--line);
    background: var(--bg);
    padding: 0 14px;
  }
  h2 {
    font-size: 1rem;
    color: var(--muted);
    margin-top: 8px;
  }
  h3 {
    font-size: 0.9rem;
    margin-top: 8px;
  }
  .total {
    font-weight: 700;
    color: var(--gold-text);
  }
  .muted {
    color: var(--muted);
  }
  .small {
    font-size: 0.85rem;
  }
  .hidden {
    display: none;
  }
  .err {
    color: var(--danger-text);
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 10px;
  }
  .entry,
  .piece,
  .box {
    padding: 12px;
    display: grid;
    gap: 10px;
  }
  .head {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .iname {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .swatch {
    width: 22px;
    height: 22px;
    border-radius: 50%;
    border: 2px solid #0008;
    flex: none;
  }
  .rm {
    width: 44px;
    min-height: 44px;
    height: 44px;
  }
  .stepper {
    display: grid;
    grid-template-columns: 56px minmax(0, 1fr) 56px;
    gap: 10px;
    align-items: center;
  }
  .step {
    height: 56px;
    border-radius: 14px;
    border: 1px solid var(--line);
    background: var(--surface-2);
    font-size: 1.8rem;
    font-weight: 700;
    line-height: 1;
  }
  .step:disabled {
    opacity: 0.4;
  }
  .count {
    height: 56px;
    text-align: center;
    font-size: 1.5rem;
    font-weight: 700;
    border-radius: 14px;
    border: 1px solid var(--line);
    background: var(--bg);
    width: 100%;
    box-sizing: border-box;
    min-width: 0;
  }
  details > .muted {
    margin: 4px 0 12px;
  }
  details > .field {
    margin-bottom: 12px;
  }
  summary {
    min-height: 44px;
    display: flex;
    align-items: center;
    cursor: pointer;
    color: var(--muted);
  }
  .grid3 {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
    gap: 10px;
  }
  .grid3 :global(input) {
    width: 100%;
    box-sizing: border-box;
  }
  .addrow {
    display: flex;
    gap: 10px;
    align-items: end;
  }
  .grow {
    flex: 1;
    min-width: 0;
  }
  textarea,
  select {
    min-height: 48px;
    border-radius: 12px;
    border: 1px solid var(--line);
    background: var(--bg);
    padding: 8px 12px;
    width: 100%;
    box-sizing: border-box;
  }
  .names li {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .ptitle {
    min-height: 48px;
    font-weight: 700;
    border-radius: 12px;
    border: 1px solid var(--line);
    background: var(--bg);
    padding: 0 12px;
    width: 100%;
    box-sizing: border-box;
  }
  .btns {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .backdrop {
    position: fixed;
    inset: 0;
    background: #000a;
    display: grid;
    place-items: end center;
    z-index: 20;
  }
  .dialog {
    width: min(520px, 100%);
    padding: 20px;
    display: grid;
    gap: 16px;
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
  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 10px;
  }
</style>
