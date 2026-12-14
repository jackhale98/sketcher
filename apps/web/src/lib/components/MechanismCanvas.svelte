<script lang="ts">
  import { fitBox, type SolverModel, type ViewTransform } from '@mechsketch/app-core';
  import { drawMechanism, jointBounds, readStyle, sizeCanvas } from '../render/scene.ts';

  interface Props {
    model: SolverModel;
    bodyIds: string[];
    q: Float64Array | null;
    /** Poses used to frame the view (e.g. a full cycle) so the camera does not jump. */
    framing: Float64Array[];
    metresPerCssPx: number;
    drivenJointId?: string;
    stale?: boolean;
    label: string;
  }

  let { model, bodyIds, q, framing, metresPerCssPx, drivenJointId, stale = false, label }: Props = $props();

  let host: HTMLDivElement;
  let canvas: HTMLCanvasElement;
  let size = $state({ w: 0, h: 0, dpr: 1 });

  const view = $derived.by((): ViewTransform | null => {
    if (size.w === 0 || framing.length === 0) return null;
    const base: ViewTransform = {
      centerX: 0,
      centerY: 0,
      zoom: 1,
      metresPerCssPx,
      width: size.w,
      height: size.h,
    };
    const box = jointBounds(framing.map((f) => ({ model, bodyIds, q: f })));
    const pad = 0.15 * Math.max(box.maxX - box.minX, box.maxY - box.minY);
    return fitBox(
      base,
      { minX: box.minX - pad, minY: box.minY - pad, maxX: box.maxX + pad, maxY: box.maxY + pad },
      24,
    );
  });

  $effect(() => {
    const ro = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const r = entry.contentRect;
      size = { w: r.width, h: r.height, dpr: window.devicePixelRatio || 1 };
    });
    ro.observe(host);
    return () => ro.disconnect();
  });

  $effect(() => {
    if (!view || !q) return;
    sizeCanvas(canvas, size.w, size.h, size.dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    drawMechanism(ctx, view, size.dpr, readStyle(host), { model, bodyIds, q, drivenJointId, stale });
  });
</script>

<div class="host" bind:this={host} role="img" aria-label={label}>
  <canvas bind:this={canvas} aria-hidden="true"></canvas>
</div>

<style>
  .host {
    position: relative;
    width: 100%;
    height: 100%;
    min-height: 0;
    overflow: hidden;
  }
  canvas {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    touch-action: none;
  }
</style>
