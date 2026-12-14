<script lang="ts">
  import type { Project } from '../lib/model';
  import { t } from '../lib/settings.svelte';
  import { focusTrap } from '../lib/focusTrap';
  import { QR_MAX_URL_LENGTH, SAFE_URL_LENGTH } from '../lib/shareLink';
  import type { QrShape } from '../lib/qr';

  let { project, performerId, onclose }: { project: Project; performerId?: string; onclose: () => void } =
    $props();

  let names = $state(true);
  // svelte-ignore state_referenced_locally
  let target = $state(performerId && project.performers.some((p) => p.id === performerId) ? performerId : '');
  let link = $state('');
  let error = $state('');
  let copied = $state(false);
  let showQr = $state(false);
  let qr = $state<QrShape | null>(null);
  let seq = 0;
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  const long = $derived(link.length > SAFE_URL_LENGTH);
  const qrOk = $derived(link.length > 0 && link.length <= QR_MAX_URL_LENGTH);

  // the codec (and fflate) load only when this dialog opens
  $effect(() => {
    const mine = ++seq;
    const opts = { names };
    const who = target;
    copied = false;
    error = '';
    void (async () => {
      try {
        const { encodeShare } = await import('../lib/shareCodec');
        const { shareUrl, performerLinkId } = await import('../lib/shareLink');
        const snap = $state.snapshot(project) as Project;
        const data = encodeShare(snap, opts);
        const idx = who ? snap.performers.findIndex((p) => p.id === who) : -1;
        if (mine !== seq) return;
        link = shareUrl(
          data,
          location.origin + location.pathname,
          idx >= 0 ? performerLinkId(idx) : undefined,
        );
      } catch {
        if (mine === seq) {
          link = '';
          error = t('share.error');
        }
      }
    })();
  });

  $effect(() => {
    const text = link;
    const want = showQr && qrOk;
    if (!want) {
      qr = null;
      return;
    }
    void import('../lib/qr').then((m) => {
      if (text === link) qr = m.qrShape(text);
    });
  });

  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      copied = true;
    } catch {
      // no clipboard permission: select the text so the user can copy by hand
      document.querySelector<HTMLTextAreaElement>('[data-testid="share-link"]')?.select();
      copied = document.execCommand?.('copy') ?? false;
    }
  }
  async function share() {
    try {
      await navigator.share({
        title: names ? project.name : 'Compas',
        text: t('share.text', { name: names ? project.name : 'Compas' }),
        url: link,
      });
    } catch {
      /* cancelled */
    }
  }
  function onKey(e: KeyboardEvent) {
    if (e.key === 'Escape') onclose();
  }
</script>

<svelte:window onkeydown={onKey} />

<div
  class="backdrop"
  role="dialog"
  aria-modal="true"
  aria-label={t('share.title')}
  tabindex="-1"
  use:focusTrap
>
  <div class="dialog card" data-testid="share-dialog">
    <h2>{t('share.title')}</h2>
    <p class="hint">{t('share.intro')}</p>

    <label class="check">
      <input type="checkbox" bind:checked={names} data-testid="share-names" />
      <span>{t('share.names')}</span>
    </label>
    <label class="field">
      <span>{t('share.opensOn')}</span>
      <select bind:value={target} data-testid="share-target">
        <option value="">{t('share.everyone')}</option>
        {#each project.performers as p (p.id)}<option value={p.id}>{p.label}</option>{/each}
      </select>
    </label>

    {#if error}<p class="err" role="alert" data-testid="share-error">{error}</p>{/if}
    <textarea
      readonly
      rows="4"
      value={link}
      aria-label={t('share.link')}
      onfocus={(e) => e.currentTarget.select()}
      data-testid="share-link"></textarea>
    <p class="hint" data-testid="share-length">{t('share.length', { n: link.length })}</p>
    {#if long}
      <p class="warn" role="status" data-testid="share-long">{t('share.long')}</p>
    {/if}

    {#if showQr && qr}
      <svg
        class="qr"
        viewBox="-4 -4 {qr.size + 8} {qr.size + 8}"
        role="img"
        aria-label={t('share.qr')}
        data-testid="share-qr"
      >
        <rect x="-4" y="-4" width={qr.size + 8} height={qr.size + 8} fill="#fff" />
        <path d={qr.d} fill="#000" />
      </svg>
    {/if}
    {#if !qrOk && link}<p class="hint" data-testid="share-noqr">{t('share.qrTooLong')}</p>{/if}
    {#if copied}<p class="ok" role="status" data-testid="share-copied">{t('share.copied')}</p>{/if}

    <div class="actions">
      <button class="btn" onclick={onclose} data-testid="share-close">{t('common.close')}</button>
      <button
        class="btn"
        disabled={!qrOk}
        aria-pressed={showQr}
        onclick={() => (showQr = !showQr)}
        data-testid="share-qr-btn"
      >
        {t('share.qr')}
      </button>
      {#if canShare}
        <button class="btn" disabled={!link} onclick={share} data-testid="share-native">
          {t('export.share')}
        </button>
      {/if}
      <button class="btn primary" disabled={!link} onclick={copy} data-testid="share-copy">
        {t('share.copy')}
      </button>
    </div>
  </div>
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    background: #000a;
    display: grid;
    place-items: end center;
    z-index: 40;
  }
  .dialog {
    width: min(520px, 100%);
    max-height: 100%;
    overflow: auto;
    padding: 20px;
    display: grid;
    gap: 12px;
    grid-template-columns: minmax(0, 1fr);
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
  .hint {
    color: var(--muted);
    font-size: 0.9rem;
  }
  .warn {
    color: var(--gold-text);
    font-size: 0.92rem;
  }
  .err {
    color: var(--danger-text);
  }
  .ok {
    color: var(--gold-text);
  }
  .check {
    display: flex;
    gap: 10px;
    align-items: center;
    min-height: 44px;
  }
  .check input {
    width: 24px;
    height: 24px;
  }
  select,
  textarea {
    min-height: 48px;
    border-radius: 12px;
    border: 1px solid var(--line);
    background: var(--bg);
    padding: 8px 12px;
    width: 100%;
  }
  textarea {
    font-family: ui-monospace, monospace;
    font-size: 0.78rem;
    word-break: break-all;
    resize: none;
  }
  .qr {
    width: min(260px, 70vw);
    justify-self: center;
    border-radius: 8px;
    background: #fff;
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    justify-content: flex-end;
  }
</style>
