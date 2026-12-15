<script lang="ts">
  /**
   * Side view (planes, ADR-016): the stack seen from the front. x across is the drawing's x; up is
   * depth, each layer a slab as thick as set (depth is drawn larger than x so thin layers show).
   * Parts are bars across their x extent on their layer's slab; axles to the ground and pins and
   * welds between layers are vertical lines through the slabs they join. Follows the motion.
   */
  import {
    PARKED_ALPHA,
    bodyLayer,
    jointWorldPoint,
    metresToUnit,
    partBox,
    planeConflicts,
    planes,
  } from '@mechsketch/app-core';
  import type { Editor } from '../editor.svelte.ts';

  let { editor }: { editor: Editor } = $props();

  const d = $derived(editor.displayDoc);
  const zs = $derived(planes(d));
  const layers = $derived(d.layers ?? []);
  const ground = $derived(d.model.groundBodyId);
  const conflicted = $derived(new Set(planeConflicts(d).map((c) => c.jointId)));

  let width = $state(300);
  const PAD = { l: 8, r: 46, t: 8, b: 18 };

  /** Bars: one per part, on its layer's slab, across its x extent. */
  const bars = $derived(
    d.model.bodies.flatMap((b) => {
      if (b.id === ground) return [];
      const l = bodyLayer(d, b.id);
      const z = l ? zs.get(l.id) : undefined;
      const box = partBox(d, b.id);
      if (!l || !z || !l.visible || !(box.minX <= box.maxX)) return [];
      return [{ id: b.id, name: b.name, x0: box.minX, x1: box.maxX, z, layer: l }];
    }),
  );
  const top = $derived(Math.max(0, ...[...zs.values()].map((z) => z.z1)));
  const xs = $derived.by(() => {
    const lo = Math.min(...bars.map((b) => b.x0));
    const hi = Math.max(...bars.map((b) => b.x1));
    return Number.isFinite(lo) && hi > lo ? ([lo, hi] as const) : ([0, 1] as const);
  });
  // Depth gets at least 14 px a layer, the whole stack at most ~140 px.
  const kz = $derived(
    top > 0
      ? Math.min(140 / top, Math.max(14 / Math.min(...[...zs.values()].map((z) => z.z1 - z.z0)), 1))
      : 1,
  );
  const H = $derived(PAD.t + top * kz + PAD.b);
  const X = (x: number) => PAD.l + ((x - xs[0]) / (xs[1] - xs[0])) * (width - PAD.l - PAD.r);
  const Z = (z: number) => PAD.t + (top - z) * kz;

  /** Axles, pins and welds: a vertical line at the joint's x, through the slabs it joins. */
  const links = $derived(
    d.model.joints.flatMap((j) => {
      if (j.purpose !== 'mechanism' || (j.kind !== 'revolute' && j.kind !== 'fixed')) return [];
      const at = jointWorldPoint(d, j);
      if (!at) return [];
      const span = [j.bodyA, j.bodyB].map((b) => {
        if (b === ground) return { z0: -2 / kz, z1: 0 };
        const l = bodyLayer(d, b);
        return (l && zs.get(l.id)) ?? null;
      });
      if (span.some((s) => !s)) return [];
      return [
        {
          id: j.id,
          x: at.x,
          z0: Math.min(span[0]!.z0, span[1]!.z0),
          z1: Math.max(span[0]!.z1, span[1]!.z1),
          weld: j.kind === 'fixed',
          ground: j.bodyA === ground || j.bodyB === ground,
        },
      ];
    }),
  );
  /** Gears, belts and racks: a dashed tie between the two parts' bars (red if they can't meet). */
  const meshes = $derived(
    d.model.joints.flatMap((j) => {
      if (j.kind !== 'gear' && j.kind !== 'belt' && j.kind !== 'rackPinion') return [];
      const a = bars.find((b) => b.id === j.bodyA);
      const b = bars.find((x) => x.id === j.bodyB);
      if (!a || !b) return [];
      const x = ((a.x0 + a.x1) / 2 + (b.x0 + b.x1) / 2) / 2;
      return [
        { id: j.id, x, za: (a.z.z0 + a.z.z1) / 2, zb: (b.z.z0 + b.z.z1) / 2, bad: conflicted.has(j.id) },
      ];
    }),
  );
  const fmt = (m: number) => `${+metresToUnit(m, d.units.length).toFixed(1)} ${d.units.length}`;
</script>

<div class="side" bind:clientWidth={width} data-testid="side-view">
  {#if bars.length === 0}
    <p class="hint">No parts yet: make parts on the layers to see the stack.</p>
  {:else}
    <svg {width} height={H} role="img" aria-label="Side view of the layer stack">
      <!-- Slabs -->
      {#each layers as l (l.id)}
        {@const z = zs.get(l.id)}
        {#if z && l.visible}
          <rect
            x={PAD.l}
            y={Z(z.z1)}
            width={width - PAD.l - PAD.r}
            height={(z.z1 - z.z0) * kz}
            fill={l.color ?? 'var(--ink)'}
            opacity={0.06}
          />
          <text x={width - PAD.r + 4} y={Z((z.z0 + z.z1) / 2) + 4} class="lbl">{l.name}</text>
        {/if}
      {/each}
      <!-- Ground under the stack -->
      <line x1={PAD.l} x2={width - PAD.r} y1={Z(0) + 2} y2={Z(0) + 2} class="ground" />
      <!-- Parts -->
      {#each bars as b (b.id)}
        <rect
          x={X(b.x0)}
          y={Z(b.z.z1) + 1}
          width={Math.max(2, X(b.x1) - X(b.x0))}
          height={Math.max(2, (b.z.z1 - b.z.z0) * kz - 2)}
          rx="2"
          fill={b.layer.color ?? 'var(--ink-3)'}
          stroke={b.layer.color ?? 'var(--ink)'}
          fill-opacity="0.35"
          opacity={b.layer.inMechanism ? 1 : PARKED_ALPHA}
        >
          <title>{b.name} on {b.layer.name}</title>
        </rect>
      {/each}
      <!-- Axles, pins, welds -->
      {#each links as k (k.id)}
        <line x1={X(k.x)} x2={X(k.x)} y1={Z(k.z1) - 2} y2={Z(k.z0) + 2} class="axle" class:weld={k.weld} />
      {/each}
      {#each meshes as m (m.id)}
        <line x1={X(m.x)} x2={X(m.x)} y1={Z(m.za)} y2={Z(m.zb)} class="mesh" class:bad={m.bad} />
        <circle cx={X(m.x)} cy={Z(m.za)} r="2.5" class="mesh-dot" class:bad={m.bad} />
        <circle cx={X(m.x)} cy={Z(m.zb)} r="2.5" class="mesh-dot" class:bad={m.bad} />
      {/each}
    </svg>
    <p class="hint">Stack {fmt(top)} deep.</p>
  {/if}
</div>

<style>
  .side {
    width: 100%;
  }
  svg {
    display: block;
  }
  .lbl {
    font: 10px var(--font-ui);
    fill: var(--ink-2);
  }
  .ground {
    stroke: var(--ink-2);
    stroke-width: 2;
  }
  .axle {
    stroke: var(--ink);
    stroke-width: 2;
  }
  .weld {
    stroke-width: 4;
  }
  .mesh {
    stroke: var(--dim);
    stroke-width: 1.5;
    stroke-dasharray: 3 2;
  }
  .mesh-dot {
    fill: var(--dim);
  }
  .bad {
    stroke: var(--accent);
    fill: var(--accent);
  }
  .hint {
    font-size: var(--text-xs);
    color: var(--ink-3);
  }
</style>
