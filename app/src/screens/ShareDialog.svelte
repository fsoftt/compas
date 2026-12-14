<script lang="ts">
  import type { Project } from '../lib/model';
  import { performerTitle } from '../lib/sheets';
  import { settings, t } from '../lib/settings.svelte';
  import { focusTrap } from '../lib/focusTrap';
  import { QR_MAX_URL_LENGTH, SAFE_URL_LENGTH } from '../lib/shareLink';
  import type { QrShape } from '../lib/qr';
  import { exportName } from '../lib/compasFile';
  import { downloadBlob, exportCompas, shareOrDownload, toBlob } from '../lib/projectIO';

  let { project, performerId, onclose }: { project: Project; performerId?: string; onclose: () => void } =
    $props();

  type Tab = 'link' | 'each' | 'file';
  let names = $state(true);
  // svelte-ignore state_referenced_locally
  let target = $state(performerId && project.performers.some((p) => p.id === performerId) ? performerId : '');
  let link = $state('');
  let error = $state('');
  let copied = $state('');
  let showQr = $state(false);
  let qr = $state<QrShape | null>(null);
  let tab = $state<Tab>('link');
  let chose = false;
  let seq = 0;
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  const canShareFiles = typeof navigator !== 'undefined' && typeof navigator.canShare === 'function';
  const long = $derived(link.length > SAFE_URL_LENGTH);
  const qrOk = $derived(link.length > 0 && link.length <= QR_MAX_URL_LENGTH);
  // a link that is too long for chat apps: the other ways go first
  const order = $derived<Tab[]>(long ? ['each', 'file', 'link'] : ['link', 'each', 'file']);
  const base = () => location.origin + location.pathname;

  function pick(k: Tab) {
    chose = true;
    tab = k;
  }

  // the codec (and fflate) load only when this dialog opens
  $effect(() => {
    const mine = ++seq;
    const opts = { names, lang: settings.lang };
    const who = target;
    copied = '';
    error = '';
    void (async () => {
      try {
        const { encodeShare } = await import('../lib/shareCodec');
        const { shareUrl, performerLinkId } = await import('../lib/shareLink');
        const snap = $state.snapshot(project) as Project;
        const data = encodeShare(snap, opts);
        const idx = who ? snap.performers.findIndex((p) => p.id === who) : -1;
        if (mine !== seq) return;
        link = shareUrl(data, base(), idx >= 0 ? performerLinkId(idx) : undefined);
        if (link.length > SAFE_URL_LENGTH && !chose) tab = 'each';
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
    const want = showQr && qrOk && tab === 'link';
    if (!want) {
      qr = null;
      return;
    }
    void import('../lib/qr').then((m) => {
      if (text === link) qr = m.qrShape(text);
    });
  });

  // ---- one short link per performer ---------------------------------------------------------------------
  let each = $state<{ id: string; title: string; url: string }[]>([]);
  let eachDone = $state(0);
  let eachSeq = 0;
  $effect(() => {
    if (tab !== 'each') return;
    const mine = ++eachSeq;
    const opts = { names, lang: settings.lang };
    each = [];
    eachDone = 0;
    void (async () => {
      try {
        const { encodeAllFocusShares } = await import('../lib/shareCodec');
        const { shareUrl } = await import('../lib/shareLink');
        const snap = $state.snapshot(project) as Project;
        const data = await encodeAllFocusShares(
          snap,
          opts,
          (d) => mine === eachSeq && (eachDone = d),
          () => mine !== eachSeq,
        );
        if (mine !== eachSeq) return;
        each = snap.performers.map((p, i) => ({
          id: p.id,
          title: names ? performerTitle(p) : p.label,
          url: shareUrl(data[i], base()),
        }));
      } catch {
        if (mine === eachSeq) error = t('share.error');
      }
    })();
    return () => void ++eachSeq;
  });
  const message = $derived(each.map((e) => `${e.title}: ${e.url}`).join('\n'));

  async function copyText(text: string, key: string) {
    try {
      await navigator.clipboard.writeText(text);
      copied = key;
    } catch {
      // no clipboard permission: select the text so the user can copy by hand
      const el = document.querySelector<HTMLTextAreaElement>('[data-testid="share-link"]');
      if (el && text === link) {
        el.select();
        copied = document.execCommand?.('copy') ? key : '';
      } else copied = '';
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
  async function shareEach(e: { title: string; url: string }) {
    try {
      await navigator.share({ title: names ? project.name : 'Compas', text: `${e.title}: `, url: e.url });
    } catch {
      /* cancelled */
    }
  }
  async function shareAll() {
    try {
      await navigator.share({ title: names ? project.name : 'Compas', text: message });
    } catch {
      /* cancelled */
    }
  }

  // ---- the .compas for students -----------------------------------------------------------------------
  // svelte-ignore state_referenced_locally
  let withAudio = $state(!!project.music?.audioId);
  let building = $state(false);
  let fileDone = $state('');
  let fileError = $state('');
  async function buildFile(viaShare: boolean) {
    building = true;
    fileDone = fileError = '';
    try {
      const ex = await exportCompas(
        $state.snapshot(project) as Project,
        withAudio,
        undefined,
        false,
        false,
        true,
      );
      const blob = toBlob((await ex.job.promise).bytes, 'application/x-compas+zip');
      const name = exportName(project);
      if (viaShare) await shareOrDownload(blob, name, project.name);
      else downloadBlob(blob, name);
      fileDone = name;
    } catch {
      fileError = t('export.error');
    } finally {
      building = false;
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
    {#if long}
      <p class="warn lead" role="status" data-testid="share-fallback">
        {t('share.fallback', { n: link.length })}
      </p>
    {/if}

    <div class="seg three" role="tablist">
      {#each order as k (k)}
        <button
          role="tab"
          aria-selected={tab === k}
          class:sel={tab === k}
          onclick={() => pick(k)}
          data-testid={`share-tab-${k}`}
        >
          {t(`share.tab.${k}`)}
        </button>
      {/each}
    </div>
    {#if error}<p class="err" role="alert" data-testid="share-error">{error}</p>{/if}

    {#if tab === 'link'}
      <label class="field">
        <span>{t('share.opensOn')}</span>
        <select bind:value={target} data-testid="share-target">
          <option value="">{t('share.everyone')}</option>
          {#each project.performers as p (p.id)}<option value={p.id}>{performerTitle(p)}</option>{/each}
        </select>
      </label>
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
      {#if copied === 'link'}<p class="ok" role="status" data-testid="share-copied">
          {t('share.copied')}
        </p>{/if}
    {:else if tab === 'each'}
      <p class="hint">{t('share.each.help')}</p>
      {#if each.length === 0}
        <p class="hint" role="status" data-testid="share-each-busy">
          {t('share.each.busy', { done: eachDone, total: project.performers.length })}
        </p>
      {:else}
        <ul class="each" data-testid="share-each">
          {#each each as e, i (e.id)}
            <li data-testid="share-each-row">
              <span class="who">
                <strong>{e.title}</strong>
                <small>{t('share.each.chars', { n: e.url.length })}</small>
              </span>
              {#if canShare}
                <button
                  class="btn"
                  onclick={() => shareEach(e)}
                  aria-label={`${t('export.share')}: ${e.title}`}
                  data-testid="share-each-native"
                >
                  {t('export.share')}
                </button>
              {/if}
              <button
                class="btn"
                onclick={() => copyText(e.url, `each-${i}`)}
                aria-label={`${t('share.copy')}: ${e.title}`}
                data-testid="share-each-copy"
              >
                {copied === `each-${i}` ? t('share.copiedShort') : t('share.copyShort')}
              </button>
            </li>
          {/each}
        </ul>
        <div class="actions">
          {#if canShare}
            <button class="btn" onclick={shareAll} data-testid="share-all-native">
              {t('share.each.shareAll')}
            </button>
          {/if}
          <button class="btn primary" onclick={() => copyText(message, 'all')} data-testid="share-copy-all">
            {t('share.each.copyAll')}
          </button>
        </div>
        {#if copied === 'all'}
          <p class="ok" role="status" data-testid="share-all-copied">
            {t('share.each.copiedAll', { n: each.length })}
          </p>
        {/if}
      {/if}
    {:else}
      <p class="hint">{t('share.file.help')}</p>
      <label class="check">
        <input
          type="checkbox"
          bind:checked={withAudio}
          disabled={building || !project.music?.audioId}
          data-testid="share-file-audio"
        />
        <span>{project.music?.audioId ? t('export.withAudio') : t('export.noAudio')}</span>
      </label>
      {#if fileError}<p class="err" role="alert" data-testid="share-file-error">{fileError}</p>{/if}
      {#if fileDone}<p class="ok" role="status" data-testid="share-file-done">
          {t('export.done', { name: fileDone })}
        </p>{/if}
      <div class="actions">
        {#if canShareFiles}
          <button
            class="btn"
            disabled={building}
            onclick={() => buildFile(true)}
            data-testid="share-file-native"
          >
            {t('export.share')}
          </button>
        {/if}
        <button
          class="btn primary"
          disabled={building}
          onclick={() => buildFile(false)}
          data-testid="share-file-download"
        >
          {building ? t('share.file.building') : t('export.download')}
        </button>
      </div>
    {/if}

    <div class="actions">
      <button class="btn" onclick={onclose} data-testid="share-close">{t('common.close')}</button>
      {#if tab === 'link'}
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
        <button
          class="btn primary"
          disabled={!link}
          onclick={() => copyText(link, 'link')}
          data-testid="share-copy"
        >
          {t('share.copy')}
        </button>
      {/if}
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
  .lead {
    background: var(--surface-2);
    border-radius: 12px;
    padding: 10px 12px;
  }
  .seg {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 4px;
  }
  .seg button {
    min-height: 44px;
    border: 1px solid var(--line);
    border-radius: 12px;
    background: var(--bg);
    color: var(--text);
    padding: 0 6px;
    font-size: 0.85rem;
  }
  .seg button.sel {
    background: var(--gold);
    color: #000;
    border-color: var(--gold);
    font-weight: 700;
  }
  .each {
    list-style: none;
    margin: 0;
    padding: 0;
    max-height: 38vh;
    overflow: auto;
    display: grid;
    gap: 6px;
  }
  .each li {
    display: flex;
    align-items: center;
    gap: 6px;
    border: 1px solid var(--line);
    border-radius: 12px;
    padding: 4px 6px 4px 12px;
  }
  .who {
    flex: 1;
    min-width: 0;
    display: grid;
  }
  .who strong {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .who small {
    color: var(--muted);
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
