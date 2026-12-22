<script lang="ts">
  /**
   * The range dial (owner feedback, G3): set where a joint starts and stops by dragging two
   * handles on a large picture of the joint. The mechanism on the canvas follows the handle being
   * dragged, so the user sees each end before setting it. Numbers stay editable for precision.
   */
  import {
    coordinateAtDialAngle,
    dialAngle,
    jointLabel,
    lineTrack,
    metresToUnit,
    parseNumber,
    unitToMetres,
  } from '@mechsketch/app-core';
  import { untrack } from 'svelte';
  import type { Editor } from '../editor.svelte.ts';
  import { notANumber } from '../typed-number.ts';

  let { editor }: { editor: Editor } = $props();

  const d = $derived(editor.rangeDial);
  const joint = $derived(d ? editor.doc.model.joints.find((j) => j.id === d.jointId) : undefined);
  const angle = $derived(d?.kind === 'angle');
  const u = $derived(editor.doc.units);
  const unit = $derived(angle ? '°' : u.length);
  const show = (v: number) => (angle ? (v * 180) / Math.PI : metresToUnit(v, u.length));
  const toSI = (v: number) => (angle ? (v * Math.PI) / 180 : unitToMetres(v, u.length));
  const fmt = (v: number) => String(+show(v).toFixed(angle ? 1 : Math.max(u.lengthPrecision, 1)));

  let from = $state(0);
  let to = $state(0);
  let fromText = $state('');
  let toText = $state('');
  let snap = $state(true);
  let track = $state({ lo: -0.05, hi: 0.05 });
  let dragging = $state<'from' | 'to' | null>(null);

  // Start from the joint's range, else its motion, else a quarter turn (or 20 mm) from now.
  let opened: string | null = null;
  $effect(() => {
    if (!d || !joint) {
      opened = null;
      return;
    }
    if (opened === d.jointId) return;
    opened = d.jointId;
    const law = editor.doc.model.drivers.find(
      (x) => x.jointId === d.jointId && x.purpose === 'mechanism',
    )?.law;
    const lim = joint.limits;
    const both = lim?.min !== undefined && lim.max !== undefined;
    const lawMatches =
      law?.kind === 'linear' &&
      (!both || (lim.min === Math.min(law.start, law.end) && lim.max === Math.max(law.start, law.end)));
    // A motion that matches the range keeps its direction (start may be the upper end).
    if (law?.kind === 'linear' && lawMatches) [from, to] = [law.start, law.end];
    else if (both) [from, to] = [lim.min!, lim.max!];
    else [from, to] = [d.current, d.current + (angle ? Math.PI / 2 : 0.02)];
    fromText = fmt(from);
    toText = fmt(to);
    track = lineTrack(d, [from, to]);
  });

  // Keep the joint in sight above the panel (on phones the panel covers the lower canvas).
  let panel = $state<HTMLElement | null>(null);
  $effect(() => {
    if (!d || !panel) return;
    const canvas = document.querySelector('[data-testid="sketch-canvas"]');
    if (!canvas) return;
    const top = panel.getBoundingClientRect().top - canvas.getBoundingClientRect().top;
    untrack(() => editor.revealRangeDial(top));
  });

  function typed(which: 'from' | 'to', text: string) {
    const v = parseNumber(text);
    if (v === null) return;
    if (which === 'from') from = toSI(v);
    else to = toSI(v);
    if (d && d.kind === 'line') track = lineTrack(d, [from, to]);
    editor.previewRange(which === 'from' ? from : to);
  }

  /** Text that is not a number gives way to the value it stood for. */
  function restoreTexts() {
    if (parseNumber(fromText) === null) fromText = fmt(from);
    if (parseNumber(toText) === null) toText = fmt(to);
  }

  function set(which: 'from' | 'to', v: number) {
    if (which === 'from') {
      from = v;
      fromText = fmt(v);
    } else {
      to = v;
      toText = fmt(v);
    }
    editor.previewRange(v);
  }

  // ---- angle dial geometry (SVG y points down) ----
  const SIZE = 260;
  const C = SIZE / 2;
  const R = 78;
  const at = (phi: number, r = R) => ({ x: C + r * Math.cos(phi), y: C - r * Math.sin(phi) });
  const arc = $derived.by(() => {
    if (!d || !angle) return '';
    const a0 = dialAngle(d, from);
    const a1 = dialAngle(d, to);
    const n = Math.max(2, Math.ceil(Math.abs(a1 - a0) / 0.05));
    const pts = Array.from({ length: n + 1 }, (_, i) => at(a0 + ((a1 - a0) * i) / n));
    return 'M' + pts.map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' L');
  });
  const arrow = $derived.by(() => {
    if (!d || !angle || from === to) return '';
    const a = dialAngle(d, to);
    const s = Math.sign(to - from);
    const tip = at(a);
    // Tangent direction of travel at the stop end, in SVG coordinates.
    const tx = -Math.sin(a) * s;
    const ty = -Math.cos(a) * s;
    const nx = Math.cos(a);
    const ny = -Math.sin(a);
    const b = { x: tip.x - tx * 9, y: tip.y - ty * 9 };
    return `M${tip.x} ${tip.y} L${b.x + nx * 5} ${b.y + ny * 5} L${b.x - nx * 5} ${b.y - ny * 5} Z`;
  });
  const turns = $derived(Math.abs(to - from) / (2 * Math.PI));

  // ---- line track geometry ----
  const W = 300;
  const X0 = 24;
  const X1 = W - 24;
  const xOf = (v: number) => X0 + ((v - track.lo) / (track.hi - track.lo)) * (X1 - X0);

  function pointer(e: PointerEvent) {
    if (!dragging || !d) return;
    const svg = e.currentTarget as SVGSVGElement;
    const r = svg.getBoundingClientRect();
    const prev = dragging === 'from' ? from : to;
    if (d.kind === 'angle') {
      const x = ((e.clientX - r.left) / r.width) * SIZE - C;
      const y = C - ((e.clientY - r.top) / r.height) * SIZE;
      if (Math.hypot(x, y) < 8) return;
      set(dragging, coordinateAtDialAngle(d, Math.atan2(y, x), prev, snap ? Math.PI / 36 : 0));
    } else {
      const x = ((e.clientX - r.left) / r.width) * W;
      let v = track.lo + ((x - X0) / (X1 - X0)) * (track.hi - track.lo);
      if (snap) v = Math.round(v / 0.0005) * 0.0005;
      set(dragging, v);
    }
  }
  function grab(which: 'from' | 'to', e: PointerEvent) {
    dragging = which;
    const svg = (e.currentTarget as Element).closest('svg')!;
    svg.setPointerCapture?.(e.pointerId);
    e.preventDefault();
  }
  function key(which: 'from' | 'to', e: KeyboardEvent) {
    const step = angle ? Math.PI / 180 : 0.0005;
    const dir =
      e.key === 'ArrowUp' || e.key === 'ArrowRight'
        ? 1
        : e.key === 'ArrowDown' || e.key === 'ArrowLeft'
          ? -1
          : 0;
    if (!dir) return;
    e.preventDefault();
    set(which, (which === 'from' ? from : to) + dir * step * (e.shiftKey ? 10 : 1));
  }

  function apply(e: SubmitEvent) {
    e.preventDefault();
    const bad = [fromText, toText].find((t) => parseNumber(t) === null);
    if (bad !== undefined) {
      editor.notice = notANumber(bad);
      restoreTexts();
      return;
    }
    if (d && editor.setJointRange(d.jointId, from, to)) editor.closeRangeDial();
  }
  function clear() {
    if (d && editor.setJointLimits(d.jointId, null)) editor.closeRangeDial();
  }
</script>

{#if d && joint}
  <section class="dial" aria-label="Joint range" data-testid="range-dial" bind:this={panel}>
    <header>
      <h2>Range · {jointLabel(editor.doc, joint, d.bodyId)}</h2>
      <button class="icon" onclick={() => editor.closeRangeDial()} aria-label="Close range">×</button>
    </header>
    {#if angle}
      <svg
        viewBox="0 0 {SIZE} {SIZE}"
        class="picture angle"
        onpointermove={pointer}
        onpointerup={() => (dragging = null)}
        onpointercancel={() => (dragging = null)}
        role="presentation"
      >
        <circle cx={C} cy={C} r={R} class="track" />
        <path d={arc} class="sweep" />
        <path d={arrow} class="arrowhead" />
        <!-- The part's arm where it is now. -->
        <line x1={C} y1={C} x2={at(d.ref, R - 14).x} y2={at(d.ref, R - 14).y} class="arm" />
        <circle cx={C} cy={C} r="9" class="pin" />
        {#each [['from', from, 'Start'], ['to', to, 'Stop']] as const as [which, v, label] (which)}
          {@const p = at(dialAngle(d, v))}
          {@const t = at(dialAngle(d, v), R + 26)}
          <g
            class="handle {which}"
            class:active={dragging === which}
            role="slider"
            tabindex="0"
            aria-label="{label} angle"
            aria-valuenow={+show(v).toFixed(1)}
            onpointerdown={(e) => grab(which, e)}
            onkeydown={(e) => key(which, e)}
            data-testid="dial-{which}"
          >
            <circle cx={p.x} cy={p.y} r="22" class="hit" />
            <circle cx={p.x} cy={p.y} r="12" class="knob" />
            <text x={t.x} y={t.y + 4} text-anchor="middle">{label}</text>
          </g>
        {/each}
      </svg>
    {:else}
      <svg
        viewBox="0 0 {W} 96"
        class="picture line"
        onpointermove={pointer}
        onpointerup={() => (dragging = null)}
        onpointercancel={() => (dragging = null)}
        role="presentation"
      >
        <line x1={X0} y1="48" x2={X1} y2="48" class="track" />
        <line x1={xOf(Math.min(from, to))} y1="48" x2={xOf(Math.max(from, to))} y2="48" class="sweep" />
        <text x={X1 + 10} y="52" class="axis">+</text>
        <line x1={xOf(d.current)} y1="36" x2={xOf(d.current)} y2="60" class="arm" />
        <text x={xOf(d.current)} y="76" text-anchor="middle" class="now">now</text>
        {#each [['from', from, 'Start'], ['to', to, 'Stop']] as const as [which, v, label] (which)}
          <g
            class="handle {which}"
            class:active={dragging === which}
            role="slider"
            tabindex="0"
            aria-label="{label} position"
            aria-valuenow={+show(v).toFixed(2)}
            onpointerdown={(e) => grab(which, e)}
            onkeydown={(e) => key(which, e)}
            data-testid="dial-{which}"
          >
            <circle cx={xOf(v)} cy="48" r="22" class="hit" />
            <circle cx={xOf(v)} cy="48" r="11" class="knob" />
            <text x={xOf(v)} y="22" text-anchor="middle">{label}</text>
          </g>
        {/each}
      </svg>
    {/if}
    <form class="fields" onsubmit={apply}>
      <label>
        Start <input
          class="num"
          inputmode="decimal"
          bind:value={fromText}
          oninput={() => typed('from', fromText)}
          onblur={restoreTexts}
          data-testid="range-min"
        />
      </label>
      <label>
        Stop <input
          class="num"
          inputmode="decimal"
          bind:value={toText}
          oninput={() => typed('to', toText)}
          onblur={restoreTexts}
          data-testid="range-max"
        />
      </label>
      <span class="unit">{unit}</span>
      <label class="snap">
        <input type="checkbox" bind:checked={snap} />
        {angle ? '5°' : '0.5 mm'} steps
      </label>
      <p class="hint">
        {angle
          ? `Turns ${to >= from ? 'anticlockwise' : 'clockwise'} ${Math.abs(show(to - from)).toFixed(0)}°${turns > 1 ? ` (${turns.toFixed(2)} turns)` : ''}.`
          : `Travels ${Math.abs(show(to - from)).toFixed(1)} ${u.length}.`}
        Drag the handles: the mechanism shows each end.
      </p>
      <div class="actions">
        {#if joint.limits}<button type="button" onclick={clear}>Clear</button>{/if}
        <button type="button" onclick={() => editor.closeRangeDial()}>Cancel</button>
        <button type="submit" class="primary" data-testid="range-apply">Set range</button>
      </div>
    </form>
  </section>
{/if}

<style>
  .dial {
    width: 320px;
    max-width: calc(100vw - 16px);
    padding: 8px 12px 12px;
    background: var(--paper-raised);
    border: 1px solid var(--rule);
    border-radius: 20px;
    box-shadow: var(--shadow-2);
    font-size: var(--text-sm);
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  h2 {
    margin: 0;
    font-size: var(--text-md);
    font-weight: 600;
  }
  .icon {
    min-width: 40px;
    min-height: 40px;
    border: 0;
    background: transparent;
    font-size: 22px;
  }
  .picture {
    display: block;
    width: 100%;
    touch-action: none;
    user-select: none;
  }
  .picture.angle {
    max-width: 240px;
    margin: 0 auto;
  }
  .track {
    fill: none;
    stroke: var(--rule-strong);
    stroke-width: 2;
    stroke-dasharray: 3 5;
  }
  .sweep {
    fill: none;
    stroke: var(--accent);
    stroke-width: 6;
    stroke-linecap: round;
    opacity: 0.45;
  }
  .arrowhead {
    fill: var(--accent);
  }
  .arm {
    stroke: var(--ink-3);
    stroke-width: 6;
    stroke-linecap: round;
  }
  .pin {
    fill: var(--paper-raised);
    stroke: var(--ink);
    stroke-width: 2.5;
  }
  .hit {
    fill: transparent;
  }
  .handle {
    cursor: grab;
    outline: none;
  }
  .handle .knob {
    stroke: var(--paper-raised);
    stroke-width: 3;
  }
  .handle.from .knob {
    fill: var(--ink);
  }
  .handle.to .knob {
    fill: var(--accent);
  }
  .handle.active .knob,
  .handle:focus-visible .knob {
    stroke: var(--ink);
    stroke-width: 4;
  }
  text {
    font: 600 12px var(--font-ui);
    fill: var(--ink-2);
  }
  .now,
  .axis {
    font-weight: 400;
    fill: var(--ink-3);
  }
  .fields {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 10px;
    margin-top: 4px;
  }
  .fields input.num {
    width: 68px;
    min-height: 36px;
    padding: 0 6px;
    font-size: 16px;
    border: 1px solid var(--rule-strong);
    border-radius: 6px;
    background: var(--paper);
    color: var(--ink);
  }
  .unit {
    color: var(--ink-3);
  }
  .snap {
    color: var(--ink-2);
  }
  .hint {
    flex-basis: 100%;
    margin: 2px 0;
    color: var(--ink-3);
  }
  .actions {
    flex-basis: 100%;
    display: flex;
    justify-content: flex-end;
    gap: 6px;
  }
  .actions button {
    min-height: 40px;
    padding: 0 14px;
  }
  @media (max-width: 719px) {
    .dial {
      width: 100%;
      max-width: none;
      border-radius: 14px 14px 10px 10px;
      box-shadow: 0 -2px 12px rgba(31, 29, 26, 0.12);
    }
    .picture.angle {
      max-width: 180px;
    }
  }
</style>
