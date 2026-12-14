<script lang="ts">
  import type { EditorStore } from '../lib/editorState.svelte';
  import type { SnapMode } from '../lib/model';
  import { settings, t } from '../lib/settings.svelte';

  let {
    store,
    onfit,
    onsheet,
    onexport,
    onshare,
  }: {
    store: EditorStore;
    onfit: () => void;
    onsheet: () => void;
    onexport: () => void;
    onshare: () => void;
  } = $props();
  const st = $derived(store.project.settings);
  const snaps: SnapMode[] = ['off', 'step', 'half'];
</script>

<div class="stack" data-testid="view-sheet">
  <h2>{t('view.title')}</h2>
  <label class="check">
    <input
      type="checkbox"
      checked={st.showGrid}
      onchange={(e) => store.setSetting('showGrid', e.currentTarget.checked)}
      data-testid="toggle-grid"
    />
    <span>{t('view.grid')}</span>
  </label>
  <label class="check">
    <input
      type="checkbox"
      checked={st.showGhost}
      onchange={(e) => store.setSetting('showGhost', e.currentTarget.checked)}
      data-testid="toggle-ghost"
    />
    <span>{t('view.ghost')}</span>
  </label>
  <label class="check">
    <input
      type="checkbox"
      checked={st.showPaths}
      onchange={(e) => store.setSetting('showPaths', e.currentTarget.checked)}
      data-testid="toggle-paths"
    />
    <span>{t('view.paths')}</span>
  </label>
  <h3>{t('view.snap')}</h3>
  <div class="seg three">
    {#each snaps as m (m)}
      <button class:sel={st.snap === m} onclick={() => store.setSetting('snap', m)} data-testid={`snap-${m}`}>
        {t(`view.snap.${m}`)}
      </button>
    {/each}
  </div>
  <h3>{t('settings.rotateView')}</h3>
  <div class="seg three">
    {#each ['auto', 'always', 'never'] as const as m (m)}
      <button
        class:sel={settings.rotateView === m}
        onclick={() => settings.setRotateView(m)}
        data-testid={`view-rotate-${m}`}
      >
        {t(`settings.rotate.${m}`)}
      </button>
    {/each}
  </div>
  <button class="btn" onclick={onfit} data-testid="fit-view">{t('editor.fit')}</button>
  <h3>{t('view.sheets')}</h3>
  <div class="seg">
    <button onclick={onsheet} data-testid="open-my-sheet">{t('view.mySheet')}</button>
    <button onclick={onexport} data-testid="open-export">{t('view.export')}</button>
  </div>
  <button class="btn" onclick={onshare} data-testid="open-share">{t('share.open')}</button>
</div>
