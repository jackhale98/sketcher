<script lang="ts">
  import { JOINT_FAMILIES, jointFamilyOf, type JointFamily } from '@mechsketch/app-core';
  import type { Editor } from '../editor.svelte.ts';
  import Icon, { type IconName } from './Icon.svelte';

  let { editor, open, onclose }: { editor: Editor; open: boolean; onclose: () => void } = $props();

  let dialog: HTMLDialogElement;
  $effect(() => {
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  });

  const ICON: Record<JointFamily, IconName> = {
    pin: 'pin',
    ground: 'ground',
    slide: 'slide',
    cam: 'cam',
    drive: 'drive',
    rope: 'rope',
  };
  const current = $derived(jointFamilyOf(editor.jointMode).family);

  function choose(f: (typeof JOINT_FAMILIES)[number]) {
    // Keep the variant when choosing the family it is already in.
    if (f.family !== current) editor.setJointMode(f.modes[0]!);
    else if (editor.toolName !== 'joint') editor.setTool('joint');
    onclose();
  }
</script>

<dialog
  bind:this={dialog}
  class="ui-dialog"
  onclose={() => !dialog.open && onclose()}
  onclick={(e) => e.target === dialog && onclose()}
  aria-labelledby="joint-picker-title"
  data-testid="joint-picker"
>
  <span class="grip" aria-hidden="true"></span>
  <div class="ui-dialog-head">
    <h2 id="joint-picker-title">Joint</h2>
    <button class="ui-round" onclick={onclose} aria-label="Close"><Icon name="close" size={18} /></button>
  </div>
  <div class="grid" role="radiogroup" aria-label="Kind of joint">
    {#each JOINT_FAMILIES as f (f.family)}
      <button
        class="fam"
        role="radio"
        aria-checked={current === f.family}
        onclick={() => choose(f)}
        data-joint-family={f.family}
      >
        <Icon name={ICON[f.family]} size={30} />
        <b>{f.label}</b>
        <span>{f.blurb}</span>
      </button>
    {/each}
  </div>
  <p class="tip">
    Pin, Slide and Drive have variants (Weld, Pin in slot, Belt and more): pick one in the card at the bottom.
    A pin can become a weld later, and a belt crossed, from the part's joints.
  </p>
</dialog>

<style>
  dialog {
    padding-bottom: max(16px, env(safe-area-inset-bottom));
  }
  .grip {
    display: block;
    width: 40px;
    height: 5px;
    margin: 10px auto 0;
    border-radius: 3px;
    background: var(--rule-strong);
  }
  @media (min-width: 720px) {
    .grip {
      display: none;
    }
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
    padding: 4px 16px 0;
  }
  @media (min-width: 720px) {
    .grid {
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }
  }
  .fam {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 6px;
    min-height: 124px;
    padding: 14px;
    border: 1px solid var(--rule);
    border-radius: 14px;
    background: var(--sheet);
    text-align: left;
    color: var(--ink);
  }
  .fam[aria-checked='true'] {
    border: 2px solid var(--ink);
    padding: 13px;
    background: var(--card);
  }
  .fam b {
    font-size: 16px;
  }
  .fam span {
    font-size: var(--text-sm);
    line-height: 1.35;
    color: var(--ink-3);
  }
  .tip {
    margin: 14px 18px 4px;
    font-size: var(--text-sm);
    line-height: 1.4;
    color: var(--ink-3);
  }
</style>
