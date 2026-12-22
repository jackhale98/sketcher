<script lang="ts">
  import Icon, { type IconName } from './Icon.svelte';

  /**
   * Help and shortcuts (M8 task 3): every tool, the touch and pen gestures, and the mouse and
   * keyboard shortcuts. Opened from Settings → Help and shortcuts, the ? key, or #help.
   */
  let { open, onclose }: { open: boolean; onclose: () => void } = $props();

  let dialog: HTMLDialogElement;
  let title: HTMLHeadingElement;
  $effect(() => {
    if (open && !dialog.open) {
      dialog.showModal();
      title.focus();
    }
    if (!open && dialog.open) dialog.close();
  });

  const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
  const mod = mac ? '⌘' : 'Ctrl';

  const TOOLS: { icon: IconName; name: string; key: string; text: string }[] = [
    {
      icon: 'select',
      name: 'Select',
      key: 'V',
      text: 'Tap to select. Drag a part to move it; parts joined to it follow. Drag on empty paper for a box: left to right takes what it encloses, right to left what it touches. Hold the button for the lasso.',
    },
    { icon: 'pen', name: 'Pen', key: 'P', text: 'Draw freehand. Ink is kept exactly as you drew it.' },
    {
      icon: 'line',
      name: 'Line, Circle, Arc',
      key: 'L C A',
      text: 'Exact shapes that snap to ends, centres and length steps. Hold Alt to draw without snapping. Type a size in their details.',
    },
    { icon: 'erase', name: 'Erase', key: 'E', text: 'Drag over ink or shapes to erase them.' },
    {
      icon: 'joint',
      name: 'Joint',
      key: 'J',
      text: 'Tap where parts meet. The button on the tool card picks the kind: pin or weld, ground, sliders and slots, cam, gears, belts and racks, rope.',
    },
    {
      icon: 'suggest',
      name: 'Suggest',
      key: 'G',
      text: 'Suggests parts and joints from your drawing. Accept, change or dismiss each one; nothing changes until you do.',
    },
    {
      icon: 'measure',
      name: 'Measure',
      key: 'M',
      text: 'Tap points to pin a distance, angle or position. Pinned measurements follow the motion.',
    },
    {
      icon: 'calibrate',
      name: 'Set scale',
      key: 'K',
      text: 'Tap a line of known length and type how long it is: every measurement becomes true.',
    },
    { icon: 'origin', name: 'Origin', key: 'O', text: 'Tap where positions are measured from.' },
  ];

  const KEYS: [string, string[][]][] = [
    ['Undo', [[mod, 'Z']]],
    ['Redo', [[mod, 'Shift', 'Z'], ...(mac ? [] : [['Ctrl', 'Y']])]],
    ['Duplicate the selected part', [[mod, 'D']]],
    ['Delete the selection', [['Delete']]],
    ['Cancel, or back to Select with nothing selected', [['Esc']]],
    ['Add to the selection', [['Shift', 'click']]],
    ['Draw without snapping', [['Alt', 'drag']]],
    [
      'Pan',
      [
        ['Space', 'drag'],
        ['Middle button', 'drag'],
      ],
    ],
    ['Zoom', [['Wheel'], ['+'], ['−']]],
    ['Zoom to 100 %', [['0']]],
    ['Show everything', [['F']]],
    ['Menu: pin or weld here, duplicate, origin', [['Right-click']]],
    ['This help', [['?']]],
  ];
</script>

<dialog
  bind:this={dialog}
  class="ui-dialog"
  onclose={() => !dialog.open && onclose()}
  onclick={(e) => e.target === dialog && onclose()}
  aria-labelledby="help-title"
  data-testid="help"
>
  <div class="ui-dialog-head">
    <h2 id="help-title" tabindex="-1" bind:this={title}>Help and shortcuts</h2>
    <button class="ui-round" onclick={onclose} aria-label="Close"><Icon name="close" size={18} /></button>
  </div>

  <div class="pad">
    <div class="ui-label first">Tools</div>
    <ul class="ui-group tools" data-testid="help-tools">
      {#each TOOLS as t (t.name)}
        <li class="ui-row tool">
          <span class="badge" aria-hidden="true"><Icon name={t.icon} size={20} /></span>
          <span class="ui-grow">
            <span class="name">
              <b>{t.name}</b>
              {#each t.key.split(' ') as k (k)}<kbd>{k}</kbd>{/each}
            </span>
            <span class="text">{t.text}</span>
          </span>
        </li>
      {/each}
    </ul>
    <p class="note">
      On a phone, Line, Circle and Arc are under Shapes; Erase, Suggest, Set scale and Origin under More.
    </p>

    <div class="ui-label">Touch and pen</div>
    <ul class="ui-group plain-list" data-testid="help-touch">
      <li class="ui-row"><span><b>Two fingers</b> pan, and pinch to zoom.</span></li>
      <li class="ui-row">
        <span>
          <b>One finger</b> draws until you use a pen, then pans. Settings → Pen and touch changes it.
        </span>
      </li>
      <li class="ui-row"><span><b>Double tap</b> an item to open its details.</span></li>
      <li class="ui-row"><span><b>Hold the Select button</b> to choose box or lasso.</span></li>
      <li class="ui-row"><span><b>Your palm</b> is ignored while the pen is on the screen.</span></li>
    </ul>

    <div class="ui-label">Mouse and keyboard</div>
    <table class="ui-group keys" data-testid="help-keys">
      <tbody>
        {#each KEYS as [what, combos] (what)}
          <tr>
            <th scope="row">{what}</th>
            <td>
              {#each combos as combo, i (i)}
                {#if i}<span class="or">or</span>{/if}
                {#each combo as k, j (j)}{#if j}<span class="plus">+</span>{/if}<kbd>{k}</kbd>{/each}
              {/each}
            </td>
          </tr>
        {/each}
      </tbody>
    </table>
    <p class="note">Tool keys: the letter beside each tool above.</p>
    <p class="note">
      What the app does not do yet:
      <a
        href="https://github.com/jackhale98/sketcher/blob/main/docs/product/known-limitations.md"
        target="_blank"
        rel="noopener"
      >
        known limitations
      </a>.
    </p>
  </div>
</dialog>

<style>
  h2:focus {
    outline: none;
  }
  .pad {
    padding: 0 20px 24px;
  }
  .first {
    margin-top: 4px;
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .tool {
    align-items: flex-start;
    padding-top: 10px;
    padding-bottom: 10px;
  }
  .badge {
    flex: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 36px;
    height: 36px;
    border-radius: 50%;
    border: 1px solid var(--rule);
    background: var(--paper-raised);
  }
  .name {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }
  .text {
    display: block;
    margin-top: 2px;
    font-size: var(--text-sm);
    line-height: 1.45;
    color: var(--ink-2);
  }
  .plain-list .ui-row {
    font-size: var(--text-sm);
    line-height: 1.45;
    padding-top: 8px;
    padding-bottom: 8px;
  }
  .plain-list b {
    margin-right: 0.25em;
  }
  kbd {
    display: inline-block;
    min-width: 1.7em;
    padding: 1px 6px;
    border: 1px solid var(--rule-strong);
    border-bottom-width: 2px;
    border-radius: 6px;
    background: var(--paper-raised);
    font-family: var(--font-num);
    font-size: 12px;
    line-height: 1.5;
    text-align: center;
    white-space: nowrap;
  }
  table.keys {
    width: 100%;
    border-collapse: separate;
    border-spacing: 0;
  }
  .keys th,
  .keys td {
    padding: 9px 14px;
    border-top: 1px solid var(--rule-soft);
    font-size: var(--text-sm);
    vertical-align: middle;
  }
  .keys tr:first-child th,
  .keys tr:first-child td {
    border-top: 0;
  }
  .keys th {
    text-align: left;
    font-weight: 500;
  }
  .keys td {
    text-align: right;
  }
  .plus,
  .or {
    margin: 0 4px;
    color: var(--ink-3);
    font-size: 12px;
  }
  .note {
    margin: 8px 4px 0;
    font-size: var(--text-sm);
    line-height: 1.4;
    color: var(--ink-3);
  }
</style>
