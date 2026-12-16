<script lang="ts">
  import type { Editor } from '../editor.svelte.ts';
  import { SAMPLES, type Sample } from '../samples.ts';
  import Icon from './Icon.svelte';

  /**
   * First-run welcome (M8 task 2): the four steps from strokes to motion, and samples one tap
   * away. Shown once on a new install, and again from Settings → Welcome and tips.
   */
  let {
    editor,
    open,
    onclose,
    onsamples,
  }: { editor: Editor; open: boolean; onclose: () => void; onsamples: () => void } = $props();

  let dialog: HTMLDialogElement;
  let title: HTMLHeadingElement;
  $effect(() => {
    if (open && !dialog.open) {
      dialog.showModal();
      title.focus();
    }
    if (!open && dialog.open) dialog.close();
  });

  /** Three to start with: a linkage, wheels, a slider. */
  const FEATURED = ['pump-linkage', 'gears-and-a-belt', 'scotch-yoke']
    .map((f) => SAMPLES.find((s) => s.file === f))
    .filter((s): s is Sample => !!s);

  async function openSample(s: Sample) {
    if (await editor.openSample(s)) onclose();
  }
</script>

<dialog
  bind:this={dialog}
  class="ui-dialog"
  onclose={() => !dialog.open && onclose()}
  onclick={(e) => e.target === dialog && onclose()}
  aria-labelledby="welcome-title"
  data-testid="welcome"
>
  <div class="ui-dialog-head">
    <!-- Focus lands on the title, not the close button (no ring before anything is touched). -->
    <h2 id="welcome-title" tabindex="-1" bind:this={title}>Welcome</h2>
    <button class="ui-round" onclick={onclose} aria-label="Close"><Icon name="close" size={18} /></button>
  </div>

  <div class="pad">
    <p class="lead">Sketch a mechanism by hand, then see how it moves. Four steps:</p>
    <ol class="steps">
      <li>
        <span class="badge" aria-hidden="true"><Icon name="pen" size={20} /></span>
        <span>
          <b>Draw.</b> Sketch with a pen or a finger; your ink stays exactly as drawn. Use Line and Circle where
          you want something exact.
        </span>
      </li>
      <li>
        <span class="badge" aria-hidden="true"><Icon name="part" size={20} /></span>
        <span>
          <b>Make parts.</b> Select the lines of one part and tap Make part. Ink that is not a part stays put, as
          the ground.
        </span>
      </li>
      <li>
        <span class="badge" aria-hidden="true"><Icon name="joint" size={20} /></span>
        <span>
          <b>Join them.</b> With the Joint tool, tap where parts meet. Pins, slots, gears, belts, cams and ropes
          are all under that button.
        </span>
      </li>
      <li>
        <span class="badge" aria-hidden="true"><Icon name="play" size={20} /></span>
        <span>
          <b>Make it move.</b> Tap a part and Drive one of its joints, then step through the motion. Measurements
          follow along.
        </span>
      </li>
    </ol>
    <p class="note">
      To measure in real units, use Set scale on a line of known length (or pick a drawing scale for a new
      sketch).
    </p>

    <div class="ui-label">Or open a sample</div>
    <div class="ui-group">
      {#each FEATURED as s (s.file)}
        <div class="ui-row">
          <button class="ui-grow plain" onclick={() => openSample(s)} data-testid="welcome-sample">
            <b>{s.title}</b>
            <span class="about">{s.about}</span>
          </button>
          <Icon name="right" size={16} />
        </div>
      {/each}
      <div class="ui-row">
        <button class="ui-grow plain" onclick={onsamples} data-testid="welcome-all-samples">
          All {SAMPLES.length} samples
        </button>
        <Icon name="right" size={16} />
      </div>
    </div>

    <button class="primary start" onclick={onclose} data-testid="welcome-start">Start drawing</button>
    <p class="note more">Every tool, gesture and shortcut: <a href="#help">Help and shortcuts</a>.</p>
  </div>
</dialog>

<style>
  h2:focus {
    outline: none;
  }
  .pad {
    padding: 0 20px 20px;
  }
  .lead {
    margin: 0 0 12px;
    font-size: var(--text-md);
    line-height: 1.45;
  }
  .steps {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .steps li {
    display: flex;
    gap: 12px;
    align-items: flex-start;
    font-size: var(--text-sm);
    line-height: 1.45;
  }
  .badge {
    flex: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 36px;
    height: 36px;
    border-radius: 50%;
    background: var(--card);
    border: 1px solid var(--rule);
  }
  .note {
    margin: 12px 0 0;
    font-size: var(--text-sm);
    line-height: 1.4;
    color: var(--ink-3);
  }
  .plain {
    min-height: 52px;
    padding: 6px 0;
    border: 0;
    background: transparent;
    text-align: left;
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 2px;
  }
  .plain .about {
    font-size: 12px;
    color: var(--ink-3);
  }
  .more {
    text-align: center;
  }
  .start {
    width: 100%;
    margin-top: 18px;
    min-height: 48px;
    font-weight: 600;
  }
</style>
