<script lang="ts">
  import { formatLength } from '@mechsketch/app-core';
  import { DECLARED_SCALES, CSS_PX_METRES } from '@mechsketch/app-core';
  import type { Editor } from '../editor.svelte.ts';
  import Icon from './Icon.svelte';

  let { editor }: { editor: Editor } = $props();

  const scale = $derived.by(() => {
    const s = editor.doc.scale;
    if (s.status === 'uncalibrated') return { text: 'Scale not set', warn: true };
    if (s.status === 'calibrated' && s.calibration)
      return {
        text: `Calibrated · ref ${formatLength(s.calibration.realLength, editor.doc.units)}`,
        warn: false,
      };
    const ratio = s.nominalMetresPerCssPx / CSS_PX_METRES;
    const named = DECLARED_SCALES.find((d) => Math.abs(d.ratio - ratio) < 1e-9);
    return { text: `Declared ${named?.label ?? `1:${ratio.toPrecision(3)}`}`, warn: false };
  });

  const save = $derived.by(() => {
    if (!editor.ready) return { text: 'Opening…', warn: false };
    switch (editor.saveStatus) {
      case 'saved':
        return { text: 'Saved', warn: false };
      case 'pending':
      case 'saving':
        return { text: 'Saving…', warn: false };
      case 'error':
        return { text: `Not saved: ${editor.saveError ?? 'error'}`, warn: true };
      case 'unavailable':
        return { text: 'Not saved: storage unavailable here', warn: true };
    }
  });
</script>

<footer class="status">
  <button
    class="scale"
    class:warn={scale.warn}
    onclick={() => editor.setTool('calibrate')}
    title="Set the drawing scale from a known length"
    aria-label={scale.warn ? 'Scale not set. Set scale.' : `${scale.text}. Set scale again.`}
    data-testid="scale-status"
  >
    {scale.text}{#if scale.warn}<span class="act">Set scale</span>{/if}
  </button>
  <span class="item hint">{editor.hint}</span>
  <span class="spacer"></span>
  <span class="zoom">
    <button class="mini" onclick={() => editor.zoomBy(1 / 1.25)} aria-label="Zoom out">
      <Icon name="minus" size={16} />
    </button>
    <button class="mini pct num" onclick={() => editor.resetZoom()} title="Reset to 100%" data-testid="zoom">
      {editor.zoomPercent}%
    </button>
    <button class="mini" onclick={() => editor.zoomBy(1.25)} aria-label="Zoom in">
      <Icon name="plus" size={16} />
    </button>
    <button class="mini" onclick={() => editor.fit()} aria-label="Fit drawing (F)" title="Fit drawing (F)">
      <Icon name="fit" size={16} />
    </button>
  </span>
  <span class="item" class:warnText={save.warn} data-testid="save-status">{save.text}</span>
</footer>

<style>
  .status {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 2px 10px;
    min-height: 36px;
    padding: 2px 8px;
    border-top: var(--hairline);
    background: var(--paper-sunk);
    font-size: var(--text-xs);
    color: var(--ink-2);
  }
  .scale {
    min-height: 30px;
    padding: 0 8px;
    font-size: var(--text-xs);
    font-weight: 600;
    background: transparent;
    border: 1px solid transparent;
  }
  .scale.warn {
    color: var(--accent);
    border-color: var(--accent);
  }
  .act {
    margin-left: 6px;
    text-decoration: underline;
  }
  .hint {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    max-width: 40ch;
  }
  .spacer {
    flex: 1;
  }
  .zoom {
    display: inline-flex;
    align-items: center;
    gap: 2px;
  }
  .mini {
    min-width: 32px;
    min-height: 30px;
    padding: 0 4px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    background: transparent;
    border-color: transparent;
    font-size: var(--text-xs);
  }
  .pct {
    min-width: 48px;
  }
  .warnText {
    color: var(--accent);
    font-weight: 600;
  }
  @media (max-width: 719px) {
    .hint {
      display: none;
    }
  }
</style>
