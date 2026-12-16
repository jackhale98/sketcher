<script lang="ts">
  import { pwa } from '../pwa.svelte.ts';
  import Icon from './Icon.svelte';
</script>

{#if pwa.needRefresh}
  <!-- At the top, clear of the tool bar and the tool card; on a phone the buttons get a row. -->
  <div class="update" role="status" data-testid="update-toast">
    <span class="msg">
      <span class="icon" aria-hidden="true"><Icon name="refresh" size={18} /></span>
      <span>
        <b>Update ready.</b>
        <span class="sub">Reload to use the new version.</span>
      </span>
    </span>
    <span class="btns">
      <button onclick={() => pwa.dismiss()} data-testid="update-later">Later</button>
      <button
        class="primary"
        onclick={() => pwa.applyUpdate()}
        disabled={pwa.busy}
        data-testid="update-reload"
      >
        {pwa.busy ? 'Updating…' : 'Reload'}
      </button>
    </span>
  </div>
{/if}

<style>
  .update {
    position: fixed;
    top: calc(64px + env(safe-area-inset-top));
    left: 50%;
    transform: translateX(-50%);
    z-index: 10;
    width: max-content;
    max-width: calc(100vw - 2 * var(--space-3));
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    gap: var(--space-2) var(--space-4);
    padding: var(--space-2) var(--space-2) var(--space-2) var(--space-4);
    border-radius: var(--radius-lg);
    background: var(--sheet);
    box-shadow: var(--shadow-2);
  }
  .msg {
    flex: 1 1 auto;
    display: flex;
    align-items: center;
    gap: var(--space-3);
    min-width: 0;
    font-size: var(--text-sm);
    line-height: 1.35;
  }
  .icon {
    flex: none;
    display: inline-flex;
  }
  .sub {
    color: var(--ink-2);
  }
  .btns {
    flex: none;
    display: flex;
    gap: var(--space-2);
  }
  .btns button {
    min-width: 88px;
    font-weight: 600;
  }
  /* Phones: the full width, the message on its own line, two full-size buttons under it. */
  @media (max-width: 719px) {
    .update {
      width: calc(100vw - 2 * var(--space-3));
      padding: var(--space-3);
    }
    .msg {
      flex-basis: 100%;
    }
    .btns {
      flex: 1 1 100%;
    }
    .btns button {
      flex: 1;
    }
  }
</style>
