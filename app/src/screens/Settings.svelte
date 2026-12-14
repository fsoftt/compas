<script lang="ts">
  import { t, settings } from '../lib/settings.svelte';
  import { formatBytes } from '../lib/audioFile';
  import { isPersisted, requestPersist, storageUsage, type StorageUsage } from '../lib/storageInfo';
  const version = __APP_VERSION__;

  let usage = $state<StorageUsage | undefined>();
  let usageLoaded = $state(false);
  let persisted = $state(false);
  let denied = $state(false);
  async function refreshStorage() {
    usage = await storageUsage();
    persisted = await isPersisted();
    usageLoaded = true;
  }
  void refreshStorage();
  async function persist() {
    denied = false;
    persisted = await requestPersist();
    denied = !persisted;
  }
</script>

<section class="page">
  <h1>{t('settings.title')}</h1>

  <div class="group card">
    <h2>{t('settings.language')}</h2>
    <div class="seg">
      <button class:sel={settings.lang === 'es'} onclick={() => settings.setLang('es')} data-testid="lang-es">
        Español
      </button>
      <button class:sel={settings.lang === 'en'} onclick={() => settings.setLang('en')} data-testid="lang-en">
        English
      </button>
    </div>
  </div>

  <div class="group card">
    <h2>{t('band.title')}</h2>
    <p class="hint">{t('band.settingsHint')}</p>
    <a class="btn" href="#/bands" data-testid="settings-bands">{t('band.open')}</a>
  </div>

  <div class="group card">
    <h2>{t('settings.theme')}</h2>
    <div class="seg">
      <button
        class:sel={settings.theme === 'dark'}
        onclick={() => settings.setTheme('dark')}
        data-testid="theme-dark"
      >
        {t('settings.theme.dark')}
      </button>
      <button
        class:sel={settings.theme === 'light'}
        onclick={() => settings.setTheme('light')}
        data-testid="theme-light"
      >
        {t('settings.theme.light')}
      </button>
    </div>
  </div>

  <div class="group card">
    <h2>{t('settings.rotateView')}</h2>
    <div class="seg three">
      {#each ['auto', 'always', 'never'] as const as m (m)}
        <button
          class:sel={settings.rotateView === m}
          onclick={() => settings.setRotateView(m)}
          data-testid={`rotate-${m}`}
        >
          {t(`settings.rotate.${m}`)}
        </button>
      {/each}
    </div>
    <p class="hint">{t('settings.rotateHint')}</p>
  </div>

  <div class="group card">
    <h2>{t('settings.pageSize')}</h2>
    <div class="seg">
      {#each ['letter', 'a4'] as const as k (k)}
        <button
          class:sel={settings.pageSize === k}
          onclick={() => settings.setPageSize(k)}
          data-testid={`pagesize-${k}`}
        >
          {k === 'letter' ? 'Letter' : 'A4'}
        </button>
      {/each}
    </div>
  </div>

  <div class="group card" data-testid="storage">
    <h2>{t('settings.storage')}</h2>
    {#if usage}
      <p data-testid="storage-used">
        {t('settings.storage.used', { used: formatBytes(usage.usage), quota: formatBytes(usage.quota) })}
      </p>
      <progress max={usage.quota} value={usage.usage} aria-label={t('settings.storage')}></progress>
    {:else if usageLoaded}
      <p class="hint" data-testid="storage-unknown">{t('settings.storage.unknown')}</p>
    {/if}
    <p class="hint" data-testid="storage-persisted">
      {persisted ? t('settings.storage.persisted') : t('settings.storage.notPersisted')}
    </p>
    {#if denied}<p class="hint" role="status" data-testid="storage-denied">
        {t('settings.storage.denied')}
      </p>{/if}
    {#if !persisted}
      <button class="btn" onclick={persist} data-testid="storage-persist">
        {t('settings.storage.persist')}
      </button>
    {/if}
  </div>

  <div class="group card">
    <h2>{t('settings.about')}</h2>
    <p>Compas · {t('settings.version', { v: version })}</p>
    <p>
      <a class="tap" href="https://github.com/fsoftt/compas" target="_blank" rel="noopener">
        {t('settings.repo')}
      </a>
    </p>
    <p><a class="tap" href="../" data-testid="landing-link">{t('settings.landing')}</a></p>
  </div>
</section>

<style>
  .page {
    padding: 20px 16px;
    max-width: 760px;
    width: 100%;
    margin: 0 auto;
    display: grid;
    gap: 16px;
    align-content: start;
  }
  h1 {
    font-size: 1.6rem;
  }
  h2 {
    font-size: 1rem;
    color: var(--muted);
  }
  .group {
    padding: 16px;
    display: grid;
    gap: 12px;
  }
  .tap {
    display: inline-flex;
    align-items: center;
    min-height: 44px;
  }
  .seg {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }
  .seg.three {
    grid-template-columns: repeat(3, 1fr);
  }
  .hint {
    color: var(--muted);
    font-size: 0.9rem;
  }
  .seg button {
    min-height: 48px;
    border-radius: 12px;
    border: 2px solid var(--line);
    background: var(--bg);
    font-weight: 600;
  }
  progress {
    width: 100%;
    height: 12px;
    accent-color: var(--gold);
  }
  .seg button.sel {
    border-color: var(--gold);
    color: var(--gold-text);
  }
</style>
