<script lang="ts">
  import { pwa } from '../pwa.svelte.ts';
</script>

{#if pwa.needRefresh}
  <div class="toast" role="status">
    <span>A new build is available.</span>
    <button class="primary" onclick={() => pwa.applyUpdate()} disabled={pwa.busy}>
      {pwa.busy ? 'Updating…' : 'Reload'}
    </button>
    <button onclick={() => pwa.dismiss()}>Later</button>
  </div>
{/if}

<style>
  .toast {
    position: fixed;
    left: 50%;
    bottom: calc(var(--space-5) + env(safe-area-inset-bottom));
    transform: translateX(-50%);
    display: flex;
    align-items: center;
    gap: var(--space-2);
    padding: var(--space-2) var(--space-2) var(--space-2) var(--space-4);
    border: 1px solid var(--ink);
    border-radius: var(--radius);
    background: var(--paper-raised);
    z-index: 10;
    max-width: calc(100vw - 2 * var(--space-3));
  }
</style>
