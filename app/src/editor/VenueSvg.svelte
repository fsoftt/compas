<script lang="ts">
  import { quad } from '../lib/animation';
  import type { Pt, Rect } from '../lib/geometry';
  import type { Venue } from '../lib/model';
  import { arrowHead, DOT_R, INK, venuePrims } from '../lib/venueDraw';
  import { t } from '../lib/settings.svelte';

  export interface SvgDot {
    x: number;
    y: number;
    color: string;
    label?: string;
    /** The performer this diagram is about. */
    hl?: boolean;
  }

  let {
    venue,
    win,
    dots,
    from = null,
    ctrl,
    label = '',
  }: { venue: Venue; win: Rect; dots: SvgDot[]; from?: Pt | null; ctrl?: Pt; label?: string } = $props();

  const prims = $derived(venuePrims(venue, win, true, t('venue.audienceFront')));
  const hl = $derived(dots.find((d) => d.hl));
  // keep dots readable on long venues: radius grows when the window is wide
  const r = $derived(Math.max(DOT_R, win.w / 70));
  const route = $derived.by(() => {
    if (!from || !hl) return '';
    if (!ctrl) return `M${from.x},${from.y} L${hl.x},${hl.y}`;
    return `M${from.x},${from.y} Q${ctrl.x},${ctrl.y} ${hl.x},${hl.y}`;
  });
  const head = $derived(
    from && hl
      ? arrowHead(ctrl ? ((a, b, c) => quad(a, c, b, 0.94))(from, hl, ctrl) : from, hl, r * 1.6)
      : '',
  );
</script>

<svg
  viewBox="{win.x} {win.y} {win.w} {win.h}"
  role="img"
  aria-label={label}
  preserveAspectRatio="xMidYMid meet"
  class="vsvg"
  style:aspect-ratio={win.w / win.h}
  style:width="min(100%, {190 * (win.w / win.h)}px)"
  data-testid="set-diagram"
>
  <rect x={win.x} y={win.y} width={win.w} height={win.h} fill="#ffffff" />
  {#each prims as p, i (i)}
    {#if p.k === 'rect'}
      <rect
        x={p.x}
        y={p.y}
        width={p.w}
        height={p.h}
        fill={p.fill ?? 'none'}
        stroke={p.stroke}
        stroke-width={p.sw}
      />
    {:else if p.k === 'line'}
      <line
        x1={p.x1}
        y1={p.y1}
        x2={p.x2}
        y2={p.y2}
        stroke={p.stroke}
        stroke-width={p.sw}
        stroke-dasharray={p.dash?.join(' ')}
      />
    {:else if p.k === 'text'}
      <text
        x={p.x}
        y={p.y}
        font-size={p.size}
        fill={p.fill}
        text-anchor="middle"
        font-family="sans-serif"
        font-weight="600"
      >
        {p.s}
      </text>
    {/if}
  {/each}
  {#each dots.filter((d) => !d.hl) as d, i (i)}
    <circle cx={d.x} cy={d.y} r={r * 0.55} fill="#9a9aaa" opacity="0.8" />
  {/each}
  {#if route}
    <path d={route} fill="none" stroke="#33334a" stroke-width={r * 0.3} />
    <polygon points={head} fill="#33334a" />
    <circle cx={from!.x} cy={from!.y} r={r * 0.8} fill="#fff" stroke="#33334a" stroke-width={r * 0.25} />
  {/if}
  {#if hl}
    <circle cx={hl.x} cy={hl.y} r={r * 1.4} fill={hl.color} stroke={INK} stroke-width={r * 0.3} />
  {/if}
</svg>

<style>
  .vsvg {
    height: auto;
    display: block;
    max-height: 190px;
    border-radius: 8px;
    border: 1px solid var(--line);
    background: #fff;
  }
</style>
