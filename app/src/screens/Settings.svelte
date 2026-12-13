<script lang="ts">
  import { t, settings } from '../lib/settings.svelte';
  const version = __APP_VERSION__;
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
  .seg button.sel {
    border-color: var(--gold);
    color: var(--gold-text);
  }
</style>
