<script lang="ts">
  import type { DofReport, SolveStatus } from '@mechsketch/app-core';

  interface Props {
    status: SolveStatus | null;
    dof: DofReport | null;
    solveMs: number | null;
    roundTripMs: number | null;
    offlineReady: boolean;
    error: string | null;
  }
  let { status, dof, solveMs, roundTripMs, offlineReady, error }: Props = $props();

  const state = $derived.by(() => {
    if (error) return { kind: 'fail', label: 'Solver error' };
    if (!status) return { kind: 'idle', label: 'Loading solver…' };
    if (!status.converged) return { kind: 'fail', label: 'Not converged' };
    if (status.singularityWarning) return { kind: 'warn', label: 'Near singular' };
    return { kind: 'ok', label: 'Converged' };
  });

  const fmt = (v: number | null | undefined, digits = 2) =>
    v === null || v === undefined || !Number.isFinite(v) ? '—' : v.toExponential(digits);
</script>

<footer class="status" aria-live="polite">
  <span class="state {state.kind}" data-testid="solver-state">
    <span class="dot" aria-hidden="true"></span>{state.label}
  </span>
  {#if status}
    <span class="item num" title="Gauss–Newton iterations">{status.iterations} it</span>
    <span class="item num" title="Max residual (SI)">res {fmt(status.residualNorm, 1)}</span>
    <span class="item num" title="Jacobian rank">rank {status.rank}</span>
  {/if}
  {#if dof}
    <span class="item num" title="Structural DOF → free after drivers">
      DOF {dof.structural} → {dof.freeAfterDrivers}
    </span>
  {/if}
  <span class="spacer"></span>
  {#if solveMs !== null}
    <span class="item num" title="Solve time inside the worker / round trip">
      {solveMs.toFixed(3)} ms · rt {roundTripMs?.toFixed(1) ?? '—'} ms
    </span>
  {/if}
  <span class="item" title="Service worker cache">{offlineReady ? 'Offline ready' : 'Online'}</span>
</footer>
{#if error || (status && !status.converged)}
  <p class="message" role="alert">{error ?? status?.message}</p>
{/if}

<style>
  .status {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-1) var(--space-3);
    min-height: 32px;
    padding: var(--space-1) var(--space-3);
    border-top: var(--hairline);
    background: var(--paper-sunk);
    font-size: var(--text-xs);
    color: var(--ink-2);
  }
  .state {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-weight: 600;
    color: var(--ink);
  }
  .dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--ink-3);
  }
  .ok .dot {
    background: var(--ok);
  }
  .warn .dot,
  .fail .dot {
    background: var(--accent);
  }
  .fail {
    color: var(--accent);
  }
  .spacer {
    flex: 1;
  }
  .message {
    margin: 0;
    padding: var(--space-2) var(--space-3);
    border-top: 1px solid var(--accent);
    color: var(--accent);
    font-size: var(--text-sm);
    background: var(--paper-raised);
  }
</style>
