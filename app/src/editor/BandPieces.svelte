<script lang="ts">
  import type { EditorStore } from '../lib/editorState.svelte';
  import type { MusicController } from '../lib/musicController.svelte';
  import { bandStore } from '../lib/storage';
  import { withPiece, type Band } from '../lib/bands';
  import { pieceFromProject } from '../lib/bandPieces';
  import { t } from '../lib/settings.svelte';

  let { store, ctl }: { store: EditorStore; ctl: MusicController } = $props();

  let mode = $state<'' | 'use' | 'save'>('');
  let bands = $state<Band[]>([]);
  let bandId = $state('');
  let pieceId = $state('');
  let title = $state('');
  let note = $state('');
  const band = $derived(bands.find((b) => b.id === bandId));

  async function open(m: 'use' | 'save') {
    note = '';
    mode = mode === m ? '' : m;
    if (!mode) return;
    bands = await bandStore.list();
    bandId = bands.find((b) => b.id === store.project.bandId)?.id ?? bands[0]?.id ?? '';
    pieceId = '';
    title = store.music.audio?.name.replace(/\.[a-z0-9]+$/i, '') || store.project.name;
  }
  $effect(() => {
    if (mode === 'use' && band && !band.pieces?.some((p) => p.id === pieceId))
      pieceId = band.pieces?.[0]?.id ?? '';
  });

  async function use() {
    const piece = band?.pieces?.find((p) => p.id === pieceId);
    if (!piece || !band) return;
    await ctl.usePiece($state.snapshot(piece) as typeof piece);
    note = t('band.pieceUsed');
    mode = '';
  }
  async function save() {
    if (!band) return;
    const piece = pieceFromProject($state.snapshot(store.project) as typeof store.project, title);
    if (!piece) return;
    await bandStore.put(withPiece($state.snapshot(band) as Band, piece));
    note = t('band.pieceSaved', { name: band.name });
    mode = '';
  }
</script>

<div class="bp" data-testid="band-pieces">
  <div class="two">
    <button
      class="btn"
      onclick={() => open('use')}
      aria-expanded={mode === 'use'}
      disabled={ctl.busy}
      data-testid="piece-use-open"
    >
      {t('band.usePiece')}
    </button>
    <button
      class="btn"
      onclick={() => open('save')}
      aria-expanded={mode === 'save'}
      disabled={!store.music.audioId}
      data-testid="piece-save-open"
    >
      {t('band.savePiece')}
    </button>
  </div>
  {#if note}<p class="muted" role="status" data-testid="piece-note">{note}</p>{/if}
  {#if mode}
    <div class="card box" data-testid={mode === 'use' ? 'piece-use' : 'piece-save'}>
      {#if !bands.length}
        <p class="muted">{t('band.noBands')}</p>
      {:else}
        <label class="field">
          <span>{t('create.band')}</span>
          <select bind:value={bandId} data-testid="piece-band-pick">
            {#each bands as b (b.id)}<option value={b.id}>{b.name}</option>{/each}
          </select>
        </label>
        {#if mode === 'use'}
          {#if band?.pieces?.length}
            <label class="field">
              <span>{t('create.piece')}</span>
              <select bind:value={pieceId} data-testid="piece-pick">
                {#each band.pieces as p (p.id)}<option value={p.id}>{p.title}</option>{/each}
              </select>
            </label>
            <button class="btn primary" onclick={use} data-testid="piece-use-go">
              {t('band.pieceApply')}
            </button>
          {:else}
            <p class="muted">{t('band.noPieces')}</p>
          {/if}
        {:else}
          <label class="field">
            <span>{t('band.pieceTitle')}</span>
            <input bind:value={title} maxlength="100" data-testid="piece-save-title" />
          </label>
          <button class="btn primary" onclick={save} disabled={!title.trim()} data-testid="piece-save-go">
            {t('common.save')}
          </button>
        {/if}
      {/if}
    </div>
  {/if}
</div>

<style>
  .bp {
    display: grid;
    gap: 10px;
  }
  .two {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }
  .box {
    padding: 12px;
    display: grid;
    gap: 10px;
  }
  select,
  input {
    min-height: 48px;
    border-radius: 12px;
    border: 1px solid var(--line);
    background: var(--bg);
    padding: 0 12px;
    width: 100%;
    box-sizing: border-box;
  }
</style>
