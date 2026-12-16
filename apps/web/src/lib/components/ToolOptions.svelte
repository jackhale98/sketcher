<script lang="ts">
  import { JOINT_MODES, MEASURE_MODES } from '@mechsketch/app-core';
  import type { Editor } from '../editor.svelte.ts';

  let { editor }: { editor: Editor } = $props();

  const sel = $derived(editor.suggestion);
  let noteText = $state('');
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

{#if editor.toolName === 'select'}
  <div class="opts" role="radiogroup" aria-label="Drag to select with">
    {#each [{ a: 'box', label: 'Box' }, { a: 'lasso', label: 'Lasso' }] as const as o (o.a)}
      <button
        role="radio"
        aria-checked={editor.selectArea === o.a}
        class:on={editor.selectArea === o.a}
        onclick={() => editor.setSelectArea(o.a)}
        data-select-area={o.a}
      >
        {o.label}
      </button>
    {/each}
  </div>
{:else if editor.toolName === 'measure' && editor.pendingNote}
  <form
    class="card note"
    aria-label="New note"
    onsubmit={(e) => {
      e.preventDefault();
      editor.addNote(noteText);
      noteText = '';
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
    <button class="primary" type="submit" disabled={!noteText.trim()} data-testid="note-add">Add note</button>
    <button type="button" onclick={() => (editor.pendingNote = null)}>Cancel</button>
  </form>
{:else if editor.toolName === 'measure'}
  <div class="opts" role="radiogroup" aria-label="Measurement kind">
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
  <div class="opts" role="radiogroup" aria-label="Kind of joint">
    {#each JOINT_MODES as m (m.mode)}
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
  {#if editor.jointMode === 'rope' && editor.ropeDrumReady}
    <div class="opts">
      <button class="primary" onclick={() => editor.finishRopeOnDrum()} data-testid="rope-finish-drum">
        End on this drum
      </button>
    </div>
  {/if}
  {#if editor.ropeOffer}
    <div class="card" role="group" aria-label="Free to swing" data-testid="rope-offer">
      <p>
        <b>
          {editor.ropeOffer.bodies
            .map((id) => editor.doc.model.bodies.find((b) => b.id === id)?.name ?? 'A part')
            .join(', ')}
        </b>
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
            Guide {editor.ropeOffer.bodies.length > 1
              ? (editor.doc.model.bodies.find((b) => b.id === id)?.name ?? 'it')
              : 'it'} along the rope
          </button>
        {/each}
        <button onclick={() => editor.guideAlongRope(null)} data-testid="rope-leave">Leave free</button>
      </div>
    </div>
  {/if}
{:else if editor.toolName === 'suggest'}
  {#if sel}
    <div class="card" role="group" aria-label="Suggestion" data-testid="suggestion-card">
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
      <span class="prompt" data-testid="suggestion-count">
        {editor.suggestions.length === 0
          ? 'Nothing to suggest: draw links whose ends meet'
          : `${editor.suggestions.length} suggestion${editor.suggestions.length === 1 ? '' : 's'}`}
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
    <span class="prompt">{editor.hint}</span>
    <button onclick={() => editor.escape()}>Cancel</button>
  </div>
{/if}

<style>
  .opts {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
    pointer-events: auto;
  }
  button {
    min-height: 36px;
    min-width: 0;
    padding: 0 10px;
    font-size: var(--text-sm);
    background: var(--paper-raised);
  }
  button.on {
    background: var(--ink);
    color: var(--paper);
    border-color: var(--ink);
  }
  button.primary {
    background: var(--ink);
    color: var(--paper);
    border-color: var(--ink);
  }
  .card {
    max-width: min(560px, calc(100vw - 16px));
    padding: 6px 8px;
    background: var(--paper-raised);
    border: 1px solid var(--accent);
    border-radius: 8px;
    pointer-events: auto;
  }
  .card p {
    margin: 0 0 6px;
    font-size: var(--text-sm);
  }
  .card.note {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    align-items: center;
  }
  .card.note input {
    flex: 1 1 180px;
    min-height: 36px;
    padding: 0 8px;
    font-size: 16px;
    border: 1px solid var(--rule-strong);
    border-radius: 6px;
    background: var(--paper);
    color: var(--ink);
  }
  .why {
    color: var(--ink-2);
  }
  .prompt {
    padding: 6px 10px;
    background: var(--paper-raised);
    border: 1px solid var(--accent);
    border-radius: 8px;
    font-size: var(--text-sm);
  }
</style>
