<script lang="ts">
  import { router, go } from './lib/router.svelte';
  import { t } from './lib/settings.svelte';
  import Home from './screens/Home.svelte';
  import Editor from './screens/Editor.svelte';
  import Settings from './screens/Settings.svelte';
  import Bands from './screens/Bands.svelte';
  import BandEditor from './screens/BandEditor.svelte';
  import { importer } from './lib/importer.svelte';
  import { takeSharedFile } from './lib/shareTarget';

  let dragging = $state(false);
  importer.onImported = (p) => go(`#/p/${p.id}`);
  importer.onView = (id) => go(`#/s/${encodeURIComponent(id)}`);
  const hasFiles = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].includes('Files');
  function dragover(e: DragEvent) {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragging = true;
  }
  function drop(e: DragEvent) {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragging = false;
    const f = e.dataTransfer?.files[0];
    if (f) void importer.ask(f);
  }
  // PWA file handler: the OS opens a .compas with the installed app
  type LaunchQueue = { setConsumer(fn: (p: { files: { getFile(): Promise<File> }[] }) => void): void };
  const lq = (window as unknown as { launchQueue?: LaunchQueue }).launchQueue;
  lq?.setConsumer(async (params) => {
    const h = params.files?.[0];
    if (h) void importer.ask(await h.getFile());
  });
  // Android share sheet: the service worker left the file in a cache and sent us to #/open
  $effect(() => {
    if (router.route.name !== 'open') return;
    history.replaceState(null, '', '#/');
    router.route = { name: 'home' };
    void takeSharedFile().then((f) => f && importer.view(f));
  });
</script>

<svelte:window
  ondragover={dragover}
  ondragleave={(e) => !e.relatedTarget && (dragging = false)}
  ondrop={drop}
/>

<div class="shell">
  <main>
    {#if router.route.name === 'editor'}
      {#key router.route.id}<Editor id={router.route.id} />{/key}
    {:else if router.route.name === 'sheet'}
      {#key router.route.id}
        {#await import('./screens/Sheet.svelte') then { default: Sheet }}
          <Sheet id={router.route.id} performer={router.route.performer} />
        {/await}
      {/key}
    {:else if router.route.name === 'view'}
      {#key router.route.data}
        {#await import('./screens/Viewer.svelte') then { default: Viewer }}
          <Viewer data={router.route.data} performer={router.route.performer} />
        {/await}
      {/key}
    {:else if router.route.name === 'show'}
      {#key router.route.id}
        {#await import('./screens/Viewer.svelte') then { default: Viewer }}
          <Viewer showId={router.route.id} />
        {/await}
      {/key}
    {:else if router.route.name === 'settings'}
      <Settings />
    {:else if router.route.name === 'bands'}
      <Bands />
    {:else if router.route.name === 'band'}
      {#key router.route.id}<BandEditor id={router.route.id} />{/key}
    {:else}
      <Home />
    {/if}
  </main>
  {#if router.route.name !== 'editor' && router.route.name !== 'sheet' && router.route.name !== 'view' && router.route.name !== 'show'}
    <nav aria-label="Main">
      <button
        class:active={router.route.name !== 'settings' &&
          router.route.name !== 'bands' &&
          router.route.name !== 'band'}
        onclick={() => go('#/')}
        data-testid="nav-home"
      >
        <svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor">
          <circle cx="7" cy="7" r="3" /><circle cx="17" cy="7" r="3" /><circle cx="7" cy="17" r="3" /><circle
            cx="17"
            cy="17"
            r="3"
          />
        </svg>
        <span>{t('nav.home')}</span>
      </button>
      <button
        class:active={router.route.name === 'bands' || router.route.name === 'band'}
        onclick={() => go('#/bands')}
        data-testid="nav-bands"
      >
        <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2">
          <circle cx="9" cy="8" r="3" /><circle cx="17" cy="9" r="2.5" /><path
            d="M3 20c0-3.5 2.7-6 6-6s6 2.5 6 6M15.5 14.5c3 0 5.5 2 5.5 5"
          />
        </svg>
        <span>{t('nav.bands')}</span>
      </button>
      <button
        class:active={router.route.name === 'settings'}
        onclick={() => go('#/settings')}
        data-testid="nav-settings"
      >
        <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2">
          <circle cx="12" cy="12" r="3" /><path
            d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1"
          />
        </svg>
        <span>{t('nav.settings')}</span>
      </button>
    </nav>
  {/if}
</div>

{#if importer.open}
  {#await import('./screens/ImportDialog.svelte') then { default: ImportDialog }}
    <ImportDialog />
  {/await}
{/if}
{#if dragging}
  <div class="drop" data-testid="drop-hint">{t('import.drop')}</div>
{/if}

<style>
  .drop {
    position: fixed;
    inset: 0;
    z-index: 60;
    display: grid;
    place-items: center;
    background: #000c;
    color: #fff;
    font-size: 1.4rem;
    font-weight: 700;
    border: 4px dashed var(--gold);
    pointer-events: none;
  }
  .shell {
    height: 100%;
    display: flex;
    flex-direction: column;
  }
  main {
    flex: 1;
    min-height: 0;
    overflow: auto;
    display: flex;
    flex-direction: column;
  }
  nav {
    display: flex;
    height: calc(var(--nav-h) + env(safe-area-inset-bottom));
    padding-bottom: env(safe-area-inset-bottom);
    background: var(--surface);
    border-top: 1px solid var(--line);
  }
  nav button {
    flex: 1;
    min-height: 48px;
    background: none;
    border: 0;
    color: var(--muted);
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 2px;
    font-size: 0.75rem;
  }
  nav button.active {
    color: var(--gold-text);
  }
</style>
