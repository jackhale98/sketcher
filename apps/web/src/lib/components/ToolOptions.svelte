<script lang="ts">
  import {
    JOINT_MODES,
    MEASURE_MODES,
    jointFamilyOf,
    jointStep,
    type JointFamily,
  } from '@mechsketch/app-core';
  import type { Editor } from '../editor.svelte.ts';
  import Icon, { type IconName } from './Icon.svelte';
  import JointPicker from './JointPicker.svelte';

  let { editor }: { editor: Editor } = $props();

  let pickerOpen = $state(false);
  const family = $derived(jointFamilyOf(editor.jointMode));
  const FAMILY_ICON: Record<JointFamily, IconName> = {
    pin: 'pin',
    ground: 'ground',
    slide: 'slide',
    cam: 'cam',
    drive: 'drive',
    rope: 'rope',
  };
  const step = $derived(editor.toolName === 'joint' ? jointStep(editor.jointMode, editor.hint) : null);
  const variants = $derived(JOINT_MODES.filter((m) => family.modes.includes(m.mode)));
  const partName = (id: string) => editor.doc.model.bodies.find((b) => b.id === id)?.name ?? 'The part';

  const sel = $derived(editor.suggestion);
  let noteText = $state('');
  // Each note starts empty: text typed for one that was cancelled does not wait for the next.
  $effect(() => {
    if (!editor.pendingNote) noteText = '';
  });
  const looseMembers = $derived(
    sel?.kind === 'pin' ? sel.members.filter((m) => m.kind === 'item').length : 0,
  );
  const title = $derived.by(() => {
    if (!sel) return '';
    if (sel.kind === 'part') return 'Make part';
    if (sel.kind === 'shape')
      return sel.shape === 'line' ? 'Straight line' : sel.shape === 'circle' ? 'Circle' : 'Arc';
    if (sel.kind === 'gear') return sel.mesh === 'external' ? 'Gears' : 'Ring gear';
    if (sel.kind === 'belt') return sel.crossed ? 'Crossed belt' : 'Belt';
    if (sel.kind === 'rack') return 'Rack and pinion';
    if (sel.kind === 'cam') return sel.guide ? 'Cam and guided follower' : 'Cam';
    if (sel.kind === 'slide') return 'Slider';
    const ground = sel.members.some((m) => m.kind === 'ground');
    const n = sel.members.length - (ground ? 1 : 0);
    return ground
      ? n > 1
        ? `Pin ${n} parts to the ground`
        : 'Pin to the ground'
      : n > 2
        ? `Pin ${n} parts`
        : 'Pin';
  });
</script>

{#if !editor.quietCard}
  <div class="toolcard" data-testid="tool-card">
    {#if editor.toolName === 'measure' && editor.pendingNote}
      <form
        class="note"
        aria-label="New note"
        onsubmit={(e) => {
          e.preventDefault();
          editor.addNote(noteText);
        }}
      >
        <!-- svelte-ignore a11y_autofocus (the form appears because the user just tapped to add a note) -->
        <input
          bind:value={noteText}
          maxlength="500"
          placeholder="Note text"
          aria-label="Note text"
          autofocus
          onkeydown={(e) => {
            e.stopPropagation();
            if (e.key === 'Escape') editor.pendingNote = null;
          }}
          data-testid="note-input"
        />
        <button class="primary" type="submit" disabled={!noteText.trim()} data-testid="note-add">
          Add note
        </button>
        <button type="button" onclick={() => (editor.pendingNote = null)}>Cancel</button>
      </form>
    {:else if editor.toolName === 'measure'}
      <div class="opts scroll" role="radiogroup" aria-label="Measurement kind">
        {#each MEASURE_MODES as m (m.mode)}
          <button
            role="radio"
            aria-checked={editor.measureMode === m.mode}
            class:on={editor.measureMode === m.mode}
            onclick={() => editor.setMeasureMode(m.mode)}
            data-measure-mode={m.mode}
          >
            {m.label}
          </button>
        {/each}
      </div>
    {:else if editor.toolName === 'joint'}
      <div class="opts joint">
        <button
          class="family"
          onclick={() => (pickerOpen = true)}
          aria-haspopup="dialog"
          aria-label="Kind of joint: {family.label}. Change"
          data-testid="joint-family"
        >
          <Icon name={FAMILY_ICON[family.family]} size={20} />
          {family.label}
          <Icon name="chevron" size={16} />
        </button>
        {#if variants.length > 1}
          <div class="opts scroll" role="radiogroup" aria-label="{family.label} variant">
            {#each variants as m (m.mode)}
              <button
                role="radio"
                aria-checked={editor.jointMode === m.mode}
                class:on={editor.jointMode === m.mode}
                onclick={() => editor.setJointMode(m.mode)}
                data-joint-mode={m.mode}
              >
                {m.label}
              </button>
            {/each}
          </div>
        {/if}
      </div>
      {#if editor.looseOffer}
        <div class="opts">
          <button class="primary" onclick={() => editor.partsThenJoint()} data-testid="loose-make-parts">
            {editor.looseOffer.ids.length > 1 ? 'Make them parts' : 'Make it a part'}
          </button>
        </div>
      {/if}
      {#if editor.jointMode === 'rope' && editor.ropeDrumReady}
        <div class="opts">
          <button class="primary" onclick={() => editor.finishRopeOnDrum()} data-testid="rope-finish-drum">
            End on this drum
          </button>
        </div>
      {/if}
      {#if editor.ropeOffer}
        <div class="offer" role="group" aria-label="Free to swing" data-testid="rope-offer">
          <p>
            <b>{editor.ropeOffer.bodies.map(partName).join(', ')}</b>
            <span class="why">
              only {editor.ropeOffer.bodies.length > 1 ? 'hang' : 'hangs'} on the rope, so {editor.ropeOffer
                .bodies.length > 1
                ? 'they swing'
                : 'it swings'} freely: the rope only sets how far along the pull.
            </span>
          </p>
          <div class="opts">
            {#each editor.ropeOffer.bodies as id (id)}
              <button class="primary" onclick={() => editor.guideAlongRope(id)} data-testid="rope-guide">
                Guide {editor.ropeOffer.bodies.length > 1 ? partName(id) : 'it'} along the rope
              </button>
            {/each}
            <button onclick={() => editor.guideAlongRope(null)} data-testid="rope-leave">Leave free</button>
          </div>
        </div>
      {/if}
      {#if editor.camOffer}
        <div class="offer" role="group" aria-label="Follower free to swing" data-testid="cam-offer">
          <p>
            <b>{partName(editor.camOffer.follower)}</b>
            <span class="why">
              only touches the cam, so it swings around it. Guide it in a straight line toward the cam's
              centre?
            </span>
          </p>
          <div class="opts">
            <button class="primary" onclick={() => editor.guideFollower(true)} data-testid="cam-guide">
              Guide it toward the cam
            </button>
            <button onclick={() => editor.guideFollower(false)} data-testid="cam-leave">Leave free</button>
          </div>
        </div>
      {/if}
    {:else if editor.toolName === 'suggest'}
      {#if sel}
        <div class="offer" role="group" aria-label="Suggestion" data-testid="suggestion-card">
          <p><b>{title}</b> <span class="why">{sel.reason}</span></p>
          <div class="opts">
            <button
              class="primary"
              onclick={() => editor.acceptSuggestion(sel.id)}
              data-testid="suggestion-accept"
            >
              Accept
            </button>
            {#if sel.kind === 'pin'}
              <button
                onclick={() => editor.acceptSuggestion(sel.id, { weld: true })}
                data-testid="suggestion-weld"
              >
                Weld instead
              </button>
              {#if looseMembers >= 2}
                <button
                  onclick={() => editor.acceptSuggestion(sel.id, { join: true })}
                  data-testid="suggestion-join"
                >
                  Join into one part
                </button>
              {/if}
            {/if}
            {#if sel.kind === 'cam' && sel.guide}
              <button
                onclick={() => editor.acceptSuggestion(sel.id, { noGuide: true })}
                data-testid="suggestion-no-guide"
              >
                Without the guide
              </button>
            {/if}
            {#if sel.kind === 'belt'}
              <button
                onclick={() => editor.acceptSuggestion(sel.id, { flip: true })}
                data-testid="suggestion-flip"
              >
                {sel.crossed ? 'Open belt instead' : 'Crossed instead'}
              </button>
            {/if}
            {#if editor.dismissed.has(sel.id)}
              <button onclick={() => editor.restoreSuggestion(sel.id)}>Restore</button>
            {:else}
              <button onclick={() => editor.dismissSuggestion(sel.id)} data-testid="suggestion-dismiss">
                Dismiss
              </button>
            {/if}
            <button onclick={() => (editor.selectedSuggestion = null)} aria-label="Back to all suggestions">
              Back
            </button>
          </div>
        </div>
      {:else}
        <div class="opts">
          <span class="count" data-testid="suggestion-count">
            {editor.suggestions.length === 0
              ? 'Nothing to suggest: draw links whose ends meet'
              : `${editor.suggestions.length} suggestion${editor.suggestions.length === 1 ? '' : 's'}`}{editor.lockingCount
              ? ` · ${editor.lockingCount} left out: ${editor.lockingCount === 1 ? 'it' : 'they'} would stop the mechanism moving`
              : ''}
          </span>
          {#if editor.suggestions.length}
            <button
              class="primary"
              onclick={() => editor.acceptAllSuggestions()}
              data-testid="suggestion-accept-all"
            >
              Accept all
            </button>
          {/if}
          {#if editor.dismissedCount}
            <button
              aria-pressed={editor.showDismissed}
              class:on={editor.showDismissed}
              onclick={() => (editor.showDismissed = !editor.showDismissed)}
            >
              Dismissed ({editor.dismissedCount})
            </button>
          {/if}
        </div>
      {/if}
    {:else if editor.toolName === 'pick'}
      <div class="opts">
        <button onclick={() => editor.escape()}>Cancel</button>
      </div>
    {/if}
    <p class="hint" data-testid="status-hint">
      {#if step && step.of > 1}<span class="step">Step {step.step} of {step.of}</span>{/if}
      <span>{editor.hint}</span>
    </p>
  </div>
{/if}

<JointPicker {editor} open={pickerOpen} onclose={() => (pickerOpen = false)} />

<style>
  .toolcard {
    display: flex;
    flex-direction: column;
    gap: 8px;
    width: max-content;
    max-width: min(560px, calc(100vw - 16px));
    padding: 10px 12px;
    background: var(--sheet);
    border: 1px solid var(--rule);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-1);
    pointer-events: auto;
  }
  .opts {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }
  .opts.scroll {
    flex-wrap: nowrap;
    overflow-x: auto;
    scrollbar-width: none;
  }
  .opts.joint {
    flex-wrap: nowrap;
  }
  button {
    flex: none;
    min-height: 40px;
    min-width: 0;
    padding: 0 12px;
    font-size: var(--text-sm);
    font-weight: 500;
    background: var(--sheet);
  }
  button.on {
    background: var(--ink);
    color: var(--sheet);
    border-color: var(--ink);
  }
  button.primary {
    background: var(--ink);
    color: var(--sheet);
    border-color: var(--ink);
  }
  .family {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 44px;
    padding: 0 10px 0 12px;
    border: 1.5px solid var(--ink);
    font-size: var(--text-md);
    font-weight: 600;
  }
  .hint {
    margin: 0;
    font-size: var(--text-md);
    line-height: 1.35;
    color: var(--ink);
  }
  .step {
    display: block;
    font-size: 12px;
    font-weight: 600;
    color: var(--ink-3);
  }
  .offer {
    padding: 10px;
    border-radius: var(--radius);
    background: var(--paper);
    border: 1px solid var(--rule);
  }
  .offer p {
    margin: 0 0 8px;
    font-size: var(--text-sm);
  }
  .why {
    color: var(--ink-2);
  }
  .count {
    font-size: var(--text-sm);
    font-weight: 600;
  }
  .note {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    align-items: center;
  }
  .note input {
    flex: 1 1 180px;
    min-height: 40px;
    padding: 0 10px;
    font-size: 16px;
    border: 1px solid var(--rule-strong);
    border-radius: var(--radius-sm);
    background: var(--card);
    color: var(--ink);
  }
</style>
