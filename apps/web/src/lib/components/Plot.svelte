<script lang="ts">
  /**
   * Minimal line plot (plan §11.2): invalid samples are gaps, never interpolated; tapping a sample
   * selects it; an optional target band is shaded. Values arrive already in display units.
   */
  interface Props {
    xs: number[];
    ys: (number | null)[];
    index: number;
    fails?: ReadonlySet<number>;
    target?: { lo: number; hi: number } | null;
    xLabel: (x: number) => string;
    yLabel: (y: number) => string;
    onpick: (i: number) => void;
    label: string;
    height?: number;
  }
  let {
    xs,
    ys,
    index,
    fails = new Set(),
    target = null,
    xLabel,
    yLabel,
    onpick,
    label,
    height = 150,
  }: Props = $props();

  let width = $state(320);
  const H = $derived(height);
  const M = { l: 58, r: 10, t: 10, b: 26 };

  const valid = $derived(ys.filter((y): y is number => y !== null && Number.isFinite(y)));
  const yr = $derived.by(() => {
    let lo = Math.min(...valid, ...(target ? [Number.isFinite(target.lo) ? target.lo : Infinity] : []));
    let hi = Math.max(...valid, ...(target ? [Number.isFinite(target.hi) ? target.hi : -Infinity] : []));
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) return [0, 1] as const;
    if (hi - lo < 1e-12) {
      lo -= 1;
      hi += 1;
    }
    const pad = (hi - lo) * 0.08;
    return [lo - pad, hi + pad] as const;
  });
  const x0 = $derived(xs[0] ?? 0);
  const x1 = $derived(xs[xs.length - 1] ?? 1);
  const sx = (x: number) => M.l + ((x - x0) / (x1 - x0 || 1)) * (width - M.l - M.r);
  const sy = (y: number) => M.t + (1 - (y - yr[0]) / (yr[1] - yr[0])) * (H - M.t - M.b);

  const path = $derived.by(() => {
    let d = '';
    let pen = false;
    ys.forEach((y, i) => {
      if (y === null || !Number.isFinite(y)) {
        pen = false;
        return;
      }
      d += `${pen ? 'L' : 'M'}${sx(xs[i]!).toFixed(1)},${sy(y).toFixed(1)}`;
      pen = true;
    });
    return d;
  });

  function pick(e: PointerEvent) {
    const r = (e.currentTarget as SVGElement).getBoundingClientRect();
    const x = e.clientX - r.left;
    let best = 0;
    xs.forEach((v, i) => {
      if (Math.abs(sx(v) - x) < Math.abs(sx(xs[best]!) - x)) best = i;
    });
    onpick(best);
  }
</script>

<div class="plot" bind:clientWidth={width} data-testid="plot">
  <svg {width} height={H} role="img" aria-label={label} onpointerdown={pick}>
    {#if target}
      {@const top = sy(Math.min(target.hi, yr[1]))}
      {@const bot = sy(Math.max(target.lo, yr[0]))}
      <rect x={M.l} y={top} width={width - M.l - M.r} height={Math.max(0, bot - top)} class="band" />
    {/if}
    <line x1={M.l} y1={H - M.b} x2={width - M.r} y2={H - M.b} class="axis" />
    <line x1={M.l} y1={M.t} x2={M.l} y2={H - M.b} class="axis" />
    <text x={M.l - 4} y={M.t + 4} class="tick" text-anchor="end">{yLabel(yr[1])}</text>
    <text x={M.l - 4} y={H - M.b} class="tick" text-anchor="end">{yLabel(yr[0])}</text>
    <text x={M.l} y={H - 8} class="tick">{xLabel(x0)}</text>
    <text x={width - M.r} y={H - 8} class="tick" text-anchor="end">{xLabel(x1)}</text>
    <path d={path} class="line" />
    {#each ys as y, i (i)}
      {#if y !== null && fails.has(i)}<circle cx={sx(xs[i]!)} cy={sy(y)} r="2.5" class="fail" />{/if}
    {/each}
    {#if xs[index] !== undefined}
      <line x1={sx(xs[index]!)} y1={M.t} x2={sx(xs[index]!)} y2={H - M.b} class="cursor" />
      {#if ys[index] !== null && ys[index] !== undefined}<circle
          cx={sx(xs[index]!)}
          cy={sy(ys[index]!)}
          r="4"
          class="dot"
        />{/if}
    {/if}
  </svg>
</div>

<style>
  .plot {
    width: 100%;
    touch-action: none;
  }
  svg {
    display: block;
    cursor: pointer;
  }
  .axis {
    stroke: var(--rule-strong);
  }
  .line {
    fill: none;
    stroke: var(--dim);
    stroke-width: 1.75;
  }
  .band {
    fill: var(--ok);
    opacity: 0.08;
  }
  .cursor {
    stroke: var(--accent);
    stroke-dasharray: 3 3;
  }
  .dot {
    fill: var(--accent);
  }
  .fail {
    fill: var(--accent);
  }
  .tick {
    font: 11px var(--font-num);
    fill: var(--ink-3);
  }
</style>
