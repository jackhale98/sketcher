<script lang="ts">
  import { untrack } from 'svelte';
  import UpdateToast from './lib/components/UpdateToast.svelte';
  import { pwa } from './lib/pwa.svelte.ts';
  import SketchApp from './lib/SketchApp.svelte';
  import SolverCheck from './lib/SolverCheck.svelte';

  // Plain #name routes only (they work in every host, including sandboxed previews).
  let route = $state(location.hash);

  $effect(() => {
    // Runs once; pwa state changes must not re-run it.
    untrack(() => pwa.start());
    const onHash = () => (route = location.hash);
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  });
</script>

{#if route === '#solver-check'}
  <SolverCheck />
{:else}
  <SketchApp />
{/if}
<UpdateToast />
