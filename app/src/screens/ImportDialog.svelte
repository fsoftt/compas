<script lang="ts">
  import { importer } from '../lib/importer.svelte';
  import { t } from '../lib/settings.svelte';
  import { focusTrap } from '../lib/focusTrap';
</script>

{#if importer.open}
  <div
    class="backdrop"
    role="dialog"
    aria-modal="true"
    aria-label={t('import.title')}
    tabindex="-1"
    use:focusTrap
  >
    <div class="dialog card" data-testid="import-dialog">
      <h2>{t('import.title')}</h2>
      {#if importer.error}
        <p class="err" role="alert" data-testid="import-error">{t(`import.err.${importer.error}`)}</p>
        <div class="actions">
          <button class="btn primary" onclick={() => importer.dismiss()} data-testid="import-ok">
            {t('common.close')}
          </button>
        </div>
      {:else if importer.choose}
        <p data-testid="import-choose">
          {t('import.choose', { name: importer.choose.unpacked.project.name })}
        </p>
        <p class="muted">{t('import.chooseHelp')}</p>
        <div class="actions">
          <button class="btn" onclick={() => importer.dismiss()} data-testid="import-cancel">
            {t('common.cancel')}
          </button>
          <button
            class="btn"
            class:primary={importer.choose.unpacked.mode !== 'viewer'}
            disabled={importer.busy}
            onclick={() => importer.chooseImport()}
            data-testid="import-edit"
          >
            {t('import.edit')}
          </button>
          <button
            class="btn"
            class:primary={importer.choose.unpacked.mode === 'viewer'}
            disabled={importer.busy}
            onclick={() => importer.chooseView()}
            data-testid="import-view"
          >
            {t('import.view')}
          </button>
        </div>
      {:else if importer.conflict}
        <p data-testid="import-conflict">
          {t('import.exists', { name: importer.conflict.existing.name })}
        </p>
        <div class="actions">
          <button class="btn" onclick={() => importer.dismiss()} data-testid="import-cancel">
            {t('common.cancel')}
          </button>
          <button
            class="btn"
            disabled={importer.busy}
            onclick={() => importer.resolve('replace', t('project.copySuffix'))}
            data-testid="import-replace"
          >
            {t('import.replace')}
          </button>
          <button
            class="btn primary"
            disabled={importer.busy}
            onclick={() => importer.resolve('copy', t('project.copySuffix'))}
            data-testid="import-copy"
          >
            {t('import.copy')}
          </button>
        </div>
      {:else}
        <p role="status" data-testid="import-busy">{t('import.reading')}</p>
      {/if}
    </div>
  </div>
{/if}

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    background: #000a;
    display: grid;
    place-items: center;
    z-index: 50;
    padding: 12px;
  }
  .dialog {
    width: min(640px, 100%);
    padding: 20px;
    display: grid;
    gap: 14px;
  }
  .err {
    color: var(--danger-text);
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    justify-content: flex-end;
  }
  @media (min-width: 700px) {
    .actions {
      flex-wrap: nowrap;
    }
    .actions :global(.btn) {
      white-space: nowrap;
    }
  }
</style>
