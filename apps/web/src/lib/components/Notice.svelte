<script lang="ts">
  /** The app's one message line. An open sheet covers the canvas, so the sheet shows it instead. */
  import type { Editor } from '../editor.svelte.ts';
  import Icon from './Icon.svelte';

  let { editor, testid = 'notice' }: { editor: Editor; testid?: string } = $props();
</script>

{#if editor.notice}
  <div class="notice" role="alert" data-testid={testid}>
    <span>{editor.notice}</span>
    <button type="button" onclick={() => (editor.notice = null)} aria-label="Dismiss">
      <Icon name="close" size={16} />
    </button>
  </div>
{/if}

<style>
  .notice {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    padding: 8px 4px 8px 14px;
    background: var(--sheet);
    border: 1px solid var(--rule);
    border-left: 4px solid var(--warn);
    border-radius: var(--radius);
    font-size: var(--text-sm);
  }
  span {
    flex: 1;
    min-width: 0;
    padding-top: 4px;
    overflow-wrap: anywhere;
  }
  button {
    min-width: 36px;
    min-height: 36px;
    padding: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    background: transparent;
    border-color: transparent;
  }
</style>
