<script lang="ts">
  import type { CollideController } from '../lib/collideController.svelte';
  import { ISSUE_KINDS, pairKey, type Issue, type IssueKind } from '../lib/collisions';
  import type { EditorStore } from '../lib/editorState.svelte';
  import { t } from '../lib/settings.svelte';

  let {
    store,
    collide,
    onjump,
  }: { store: EditorStore; collide: CollideController; onjump: (issue: Issue) => void } = $props();

  let filter = $state<'all' | IssueKind>('all');
  let activeKey = $state('');
  let msg = $state('');
  const MAX_ROWS = 150;

  const st = $derived(store.project.settings);
  const cfg = $derived.by(() => {
    void store.rev;
    return collide.settings;
  });
  const shown = $derived(collide.issues.filter((i) => filter === 'all' || i.kind === filter));
  const labels = $derived(new Map(store.project.performers.map((p) => [p.id, p.label])));
  const lab = (id: string) => labels.get(id) ?? id;
  const r1 = (n: number) => String(Math.round(n * 10) / 10);

  function where(i: Issue) {
    const name = store.project.sets[i.setIndex]?.name ?? '';
    return i.phase === 'move'
      ? t('collide.where.move', {
          set: name,
          n: Math.max(1, Math.round(i.tAt - store.tl.moveStart[i.setIndex])),
        })
      : t('collide.where.set', { set: name });
  }
  function what(i: Issue) {
    switch (i.kind) {
      case 'proximity':
      case 'overlap':
        return t(`collide.item.${i.kind}`, { a: lab(i.a), b: lab(i.b ?? ''), d: r1(i.value) });
      case 'stride':
        return t('collide.item.stride', { a: lab(i.a), s: r1(i.value), max: r1(cfg.maxStride) });
      case 'venue':
        return t('collide.item.venue', { a: lab(i.a), d: r1(i.value) });
    }
  }

  function open(i: Issue) {
    activeKey = i.key;
    msg = '';
    if (collide.fix && collide.fix.issue.key !== i.key) collide.cancelFix();
    onjump(i);
  }

  async function fix(i: Issue) {
    msg = '';
    const f = await collide.preview(i);
    if (!f) msg = t('collide.fixNone');
  }
  function apply() {
    collide.applyFix();
  }
  const ignorable = (i: Issue) => (i.kind === 'proximity' || i.kind === 'overlap') && !!i.b;
  const ignoreList = $derived(Array.isArray(st.collideIgnore) ? st.collideIgnore : []);
  function ignore(i: Issue) {
    if (!i.b) return;
    const k = pairKey(i.a, i.b);
    if (!ignoreList.includes(k)) store.setSetting('collideIgnore', [...ignoreList, k]);
  }
  function unignore(k: string) {
    store.setSetting(
      'collideIgnore',
      ignoreList.filter((x) => x !== k),
    );
  }
  const pairLabel = (k: string) =>
    k
      .split('|')
      .map((id) => lab(id))
      .join(' + ');
  function setNum(key: 'collideMin' | 'collideMaxStride', v: string, lo: number, hi: number) {
    const n = Number(v);
    if (Number.isFinite(n) && n >= lo && n <= hi) store.setSetting(key, n);
  }
</script>

<div class="stack" data-testid="review-sheet">
  <h2>{t('sheet.review')}</h2>
  <p class="muted" role="status" data-testid="review-status">
    {collide.busy
      ? t('collide.analyzing')
      : collide.issues.length === 0
        ? t('collide.none')
        : t('collide.done', { ms: Math.round(collide.lastMs) })}
  </p>

  <div class="seg five" role="group" aria-label={t('sheet.review')}>
    <button class:sel={filter === 'all'} onclick={() => (filter = 'all')} data-testid="review-filter-all">
      {t('collide.all')} <b>{collide.issues.length}</b>
    </button>
    {#each ISSUE_KINDS as k (k)}
      <button
        class:sel={filter === k}
        onclick={() => (filter = k)}
        title={t(`collide.kind.${k}`)}
        data-testid={`review-filter-${k}`}
        data-count={collide.counts[k]}
      >
        {t(`collide.short.${k}`)} <b data-testid={`review-count-${k}`}>{collide.counts[k]}</b>
      </button>
    {/each}
  </div>

  {#if collide.fix}
    <div class="fix" role="group" data-testid="review-fix">
      <p>
        {t('collide.fixPreview', { a: lab(collide.fix.fix.id), d: r1(collide.fix.fix.minDist) })}
      </p>
      <div class="btns">
        <button class="btn" onclick={() => collide.cancelFix()} data-testid="review-fix-discard">
          {t('collide.fixDiscard')}
        </button>
        <button class="btn primary" onclick={apply} data-testid="review-fix-apply">
          {t('collide.fixApply')}
        </button>
      </div>
    </div>
  {/if}
  {#if msg}<p class="muted" role="status" data-testid="review-msg">{msg}</p>{/if}

  <ul class="issues" data-testid="review-list">
    {#each shown.slice(0, MAX_ROWS) as i (i.key)}
      <li class:active={i.key === activeKey}>
        <button
          class="item"
          onclick={() => open(i)}
          aria-label={`${t('collide.jump')}: ${where(i)}. ${what(i)}`}
          data-testid="review-item"
          data-kind={i.kind}
          data-set={i.setIndex}
          data-at={Math.round(i.tAt * 100) / 100}
        >
          <small class={`k ${i.kind}`}>{t(`collide.short.${i.kind}`)}</small>
          <span class="w">{where(i)}</span>
          <span>{what(i)}</span>
        </button>
        {#if i.key === activeKey}
          <div class="btns acts">
            {#if i.kind === 'proximity'}
              <button
                class="btn"
                disabled={collide.fixBusy}
                onclick={() => fix(i)}
                data-testid="review-fix-btn"
              >
                {collide.fixBusy ? t('collide.fixing') : t('collide.fix')}
              </button>
            {/if}
            {#if ignorable(i)}
              <button class="btn" onclick={() => ignore(i)} data-testid="review-ignore">
                {t('collide.ignore')}
              </button>
            {/if}
          </div>
        {/if}
      </li>
    {/each}
  </ul>
  {#if shown.length > MAX_ROWS}
    <p class="muted">+{shown.length - MAX_ROWS}</p>
  {/if}

  <h3>{t('collide.settings')}</h3>
  <div class="grid2">
    <label class="field">
      <span>{t('collide.minDist')}</span>
      <input
        type="number"
        min="0.25"
        max="6"
        step="0.25"
        value={cfg.minDist}
        onchange={(e) => setNum('collideMin', e.currentTarget.value, 0.25, 6)}
        data-testid="review-min"
      />
    </label>
    <label class="field">
      <span>{t('collide.maxStride')}</span>
      <input
        type="number"
        min="0.5"
        max="4"
        step="0.05"
        value={Math.round(cfg.maxStride * 100) / 100}
        onchange={(e) => setNum('collideMaxStride', e.currentTarget.value, 0.5, 4)}
        data-testid="review-stride"
      />
    </label>
  </div>
  <label class="check">
    <input
      type="checkbox"
      checked={st.collideLive !== false}
      onchange={(e) => store.setSetting('collideLive', e.currentTarget.checked)}
      data-testid="review-live"
    />
    <span>{t('collide.live')}</span>
  </label>
  <h3>{t('collide.ignored')}</h3>
  {#if ignoreList.length === 0}
    <p class="muted">{t('collide.ignoredNone')}</p>
  {:else}
    <ul class="ign" data-testid="review-ignored">
      {#each ignoreList as k (k)}
        <li>
          <span>{pairLabel(k)}</span>
          <button class="btn" onclick={() => unignore(k)} data-testid="review-unignore">
            {t('collide.unignore')}
          </button>
        </li>
      {/each}
    </ul>
  {/if}
  <button class="btn" onclick={() => collide.schedule(true)} data-testid="review-rerun">
    {t('collide.rerun')}
  </button>
</div>

<style>
  .seg.five {
    grid-template-columns: repeat(5, 1fr);
  }
  .seg.five button {
    font-size: 0.78rem;
    display: grid;
    gap: 2px;
    align-content: center;
    padding: 2px;
  }
  .issues,
  .ign {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 6px;
  }
  .issues li.active .item {
    border-color: var(--gold);
  }
  .item {
    width: 100%;
    min-height: 48px;
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 2px 8px;
    text-align: left;
    padding: 6px 10px;
    border-radius: 12px;
    border: 2px solid var(--line);
    background: var(--bg);
    color: var(--text);
  }
  .item .k {
    grid-row: span 2;
    align-self: center;
    font-weight: 700;
    color: var(--danger-text);
  }
  .item .w {
    color: var(--muted);
    font-size: 0.8rem;
  }
  .acts {
    margin-top: 6px;
  }
  .fix {
    border: 2px solid var(--gold);
    border-radius: 12px;
    padding: 10px;
    display: grid;
    gap: 8px;
  }
  .ign li {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
</style>
