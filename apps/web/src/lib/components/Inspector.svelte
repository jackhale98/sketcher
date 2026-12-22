<script lang="ts">
  import { viewport } from '../viewport.svelte.ts';
  import { untrack } from 'svelte';
  import {
    findScaleDimension,
    jointSwitches,
    type JointMode,
    formatAngle,
    formatLength,
    isApproximate,
    metresToUnit,
    unitToMetres,
    isDrivable,
    jointLabels,
    parseNumber,
    mechanismJointsOf,
    bodyLayer,
    sharedShafts,
  } from '@mechsketch/app-core';
  import type { Measurement } from '@mechsketch/schema';
  import { sampleCount, strokeChord } from '@mechsketch/sketch';
  import type { Editor } from '../editor.svelte.ts';
  import { applyTyped, notANumber } from '../typed-number.ts';
  import Icon from './Icon.svelte';

  let { editor, onsweep }: { editor: Editor; onsweep: (bodyId: string) => void } = $props();

  const d = $derived(editor.displayDoc);
  const ids = $derived([...editor.selection]);
  type Sel =
    | { kind: 'primitive'; p: (typeof d.sketch.primitives)[number] }
    | { kind: 'stroke'; s: (typeof d.sketch.strokes)[number] }
    | { kind: 'part'; b: (typeof d.model.bodies)[number] }
    | { kind: 'measurement'; m: Measurement }
    | { kind: 'underlay'; u: (typeof d.underlays)[number] }
    | { kind: 'note'; a: NonNullable<typeof d.annotations>[number] };
  const one = $derived.by((): Sel | null => {
    if (ids.length !== 1) return null;
    const id = ids[0]!;
    const p = d.sketch.primitives.find((x) => x.id === id);
    if (p) return { kind: 'primitive', p };
    const s = d.sketch.strokes.find((x) => x.id === id);
    if (s) return { kind: 'stroke', s };
    const b = d.model.bodies.find((x) => x.id === id && x.id !== d.model.groundBodyId);
    if (b) return { kind: 'part', b };
    const m = d.measurements.find((x) => x.id === id);
    if (m) return { kind: 'measurement', m };
    const u = d.underlays.find((x) => x.id === id);
    if (u) return { kind: 'underlay', u };
    const a = d.annotations?.find((x) => x.id === id);
    return a ? { kind: 'note', a } : null;
  });
  const looseCount = $derived(
    ids.filter(
      (id) =>
        d.sketch.strokes.some((s) => s.id === id && !s.ownerBodyId) ||
        d.sketch.primitives.some((p) => p.id === id && !p.ownerBodyId),
    ).length,
  );
  /** With one part and loose ink selected, Make part adds the ink to that part. */
  const extend = $derived(looseCount > 0 ? editor.partToExtend() : null);
  const makeLabel = $derived(extend ? `Add to ${extend.name}` : 'Make part');
  // "Select more" ends with the selection.
  $effect(() => {
    if (ids.length === 0) editor.setMultiSelect(false);
  });
  const u = $derived(d.units);
  /** The dimension pinned when the scale was set; editing it rescales the whole sheet. */
  const scaleDimId = $derived(findScaleDimension(editor.doc)?.id ?? null);
  const approx = $derived(isApproximate(d));
  const L = (m: number) => formatLength(m, u, { approximate: approx });
  const A = (t: number) => formatAngle(t, u);
  const fieldValue = (m: number) =>
    String(Number(metresToUnit(m, u.length).toFixed(Math.max(u.lengthPrecision, 3))));
  const say = (message: string) => (editor.notice = message);
  const positive = (v: number) => (v > 0 ? null : 'Enter a length above 0.');
  /** A length field changed: apply it, or put `was` back. */
  const commitLength = (e: Event, was: string, apply: (metres: number) => boolean) =>
    applyTyped(
      say,
      e.currentTarget as HTMLInputElement,
      was,
      (v) => apply(unitToMetres(v, u.length)),
      positive,
    );

  function moveBy(bodyId: string) {
    const [dx, dy] = [parseNumber(moveX), parseNumber(moveY)];
    if (dx === null || dy === null) say(notANumber(dx === null ? moveX : moveY));
    else editor.movePart(bodyId, unitToMetres(dx, u.length), unitToMetres(dy, u.length));
  }
  function rotateBy(bodyId: string) {
    const deg = parseNumber(turn);
    if (deg === null) say(notANumber(turn));
    else editor.rotatePart(bodyId, (deg * Math.PI) / 180);
  }

  function onKey(e: KeyboardEvent) {
    if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur();
    e.stopPropagation();
  }

  let moveX = $state('0');
  let moveY = $state('0');
  let turn = $state('15');

  const title = $derived.by(() => {
    if (!one) return `${ids.length} items`;
    switch (one.kind) {
      case 'primitive':
        return (
          { segment: 'Line', circle: 'Circle', arc: 'Arc', point: 'Point', polyline: 'Polyline' } as const
        )[one.p.kind];
      case 'stroke':
        return 'Ink stroke';
      case 'part':
        return one.b.name;
      case 'measurement':
        return one.m.name;
      case 'underlay':
        return one.u.name ?? 'Image';
      case 'note':
        return 'Note';
    }
  });

  const isAngle = (m: Measurement) => m.kind === 'angle';
  const targetUnit = (m: Measurement) => (isAngle(m) ? '°' : u.length);
  const toDisplay = (m: Measurement, v: number) =>
    isAngle(m) ? (v * 180) / Math.PI : metresToUnit(v, u.length);
  const fromDisplay = (m: Measurement, v: number) =>
    isAngle(m) ? (v * Math.PI) / 180 : unitToMetres(v, u.length);

  /**
   * Phones: the inspector is a bottom sheet, collapsed to one row by default so the drawing stays
   * visible; tap or swipe the handle to expand. Wider screens show it in full unless folded with
   * its chevron, and the fold is kept between selections. Make part folds it everywhere, so
   * turning many lines into parts never works under a large panel.
   */
  let expanded = $state(untrack(() => viewport.wide));
  // A new selection starts collapsed on phones, so a tap or drag never covers the drawing; a
  // double tap on the item (or the handle) opens the details.
  let seenKey = '';
  let seenRequest = untrack(() => editor.detailsRequest);
  let seenMade = untrack(() => editor.partMade);
  $effect(() => {
    const key = ids.join(',');
    const request = editor.detailsRequest;
    const made = editor.partMade;
    if (request !== seenRequest) expanded = true;
    else if (made !== seenMade) expanded = false;
    else if (key !== seenKey && !viewport.wide) expanded = false;
    seenKey = key;
    seenRequest = request;
    seenMade = made;
  });
  // Phones: while something is picked on the drawing, the details step aside.
  $effect(() => {
    if (editor.toolName === 'pick' && !viewport.wide) expanded = false;
  });
  // Phones: opening the details must not hide the part they are about.
  let panel = $state<HTMLElement>();
  $effect(() => {
    if (!expanded || viewport.wide || !panel) return;
    const canvas = document.querySelector('[data-testid="sketch-canvas"]');
    if (!canvas) return;
    const top = panel.getBoundingClientRect().top - canvas.getBoundingClientRect().top;
    // Closed again, the drawing goes back to where it was.
    const back = untrack(() => editor.revealSelection(top));
    return () => untrack(back);
  });
  let swipeY: number | null = null;
  /** The whole top row is the handle: swipe it up or down, or tap it (its buttons excepted). */
  function handleDown(e: PointerEvent) {
    if ((e.target as Element).closest('header button, header input')) return;
    swipeY = e.clientY;
    // Keep the release on the handle even when the finger ends over the canvas.
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
  }
  function handleUp(e: PointerEvent) {
    if (swipeY === null) return;
    const dy = e.clientY - swipeY;
    swipeY = null;
    if (dy < -24) expanded = true;
    else if (dy > 24) expanded = false;
    else expanded = !expanded;
  }

  /** One line shown in the collapsed sheet. */
  const summary = $derived.by((): string => {
    if (!one) return ids.length > 1 ? `${ids.length} items` : '';
    switch (one.kind) {
      case 'primitive':
        return one.p.kind === 'segment'
          ? `L ${L(Math.hypot(one.p.end.x - one.p.start.x, one.p.end.y - one.p.start.y))}`
          : '';
      case 'part': {
        const js = mechanismJointsOf(editor.doc, one.b.id);
        const n = js.length;
        const g = editor.doc.model.groundBodyId;
        const grounded = js.some((j) => j.bodyA === g || j.bodyB === g);
        const count = n ? `${n} joint${n > 1 ? 's' : ''}` : 'No joints yet';
        return grounded ? `Held by the ground · ${count}` : count;
      }
      case 'measurement': {
        const v = editor.evaluated.get(one.m.id);
        return v?.scalar !== null && v?.scalar !== undefined
          ? one.m.kind === 'angle'
            ? formatAngle(v.scalar, u)
            : L(v.scalar)
          : '';
      }
      default:
        return '';
    }
  });

  function setTarget(m: Measurement, patch: { op?: string; value?: number; tolerance?: number }): boolean {
    const op = (patch.op ?? m.target?.op ?? '>=') as '>=' | '<=' | '==';
    if (patch.op === '') {
      const { target: _t, ...rest } = m;
      return editor.updateMeasurement(rest as Measurement);
    }
    const value = patch.value ?? m.target?.value ?? 0;
    const tolerance = patch.tolerance ?? m.target?.tolerance;
    return editor.updateMeasurement({
      ...m,
      target: { op, value, ...(tolerance ? { tolerance } : {}) },
    } as Measurement);
  }

  /** In-place switches (a driven joint keeps its kind: stop driving it first). */
  const SWITCH_LABEL: Partial<Record<JointMode, string>> = {
    weld: 'Weld instead',
    pin: 'Pin instead',
    crossed: 'Cross it',
    belt: 'Uncross',
  };
  const SWITCH_TITLE: Partial<Record<JointMode, string>> = {
    weld: 'Lock the parts together where they are now',
    pin: 'Let the parts turn about this point',
    crossed: 'Cross the belt: the pulleys turn opposite ways',
    belt: 'An open belt: the pulleys turn the same way',
  };
</script>

{#if ids.length > 0}
  <section
    class="inspector"
    class:collapsed={!expanded}
    class:dragging={editor.dragging}
    aria-label="Selection"
    data-testid="inspector"
    bind:this={panel}
  >
    <button
      class="handle"
      aria-expanded={expanded}
      aria-label={expanded ? 'Collapse details' : 'Show details'}
      onpointerdown={handleDown}
      onpointerup={handleUp}
      onpointercancel={() => (swipeY = null)}
      onkeydown={(e) =>
        e.key === 'Enter' || e.key === ' ' ? ((expanded = !expanded), e.preventDefault()) : null}
      data-testid="inspector-toggle"
    >
      <span class="grip" aria-hidden="true"></span>
    </button>
    <!-- svelte-ignore a11y_no_static_element_interactions (the handle button above is the accessible control) -->
    <header onpointerdown={handleDown} onpointerup={handleUp} onpointercancel={() => (swipeY = null)}>
      <div class="titles">
        <h2>{title}</h2>
        {#if summary && summary !== title}<span class="summary">{summary}</span>{/if}
      </div>
      {#if looseCount > 0 && !expanded}
        <!-- Collapsed: the main action without expanding it. -->
        <button class="quick primary" onclick={() => editor.makePart()} data-testid="quick-make-part">
          {makeLabel}
        </button>
      {/if}
      {#if viewport.wide}
        <button
          class="icon"
          onclick={() => (expanded = !expanded)}
          aria-expanded={expanded}
          aria-label={expanded ? 'Fold the details' : 'Show the details'}
          title={expanded ? 'Fold to one line' : 'Show the details'}
          data-testid="inspector-fold"
        >
          <Icon name={expanded ? 'chevron' : 'up'} size={18} />
        </button>
      {/if}
      <button
        class="icon"
        class:on={editor.multiSelect}
        aria-pressed={editor.multiSelect}
        onclick={() => {
          editor.setMultiSelect(!editor.multiSelect);
          if (editor.toolName !== 'select') editor.setTool('select');
        }}
        aria-label="Select more"
        title="Select more: tap items to add or remove them (Shift with a mouse)"
        data-testid="select-more"
      >
        <Icon name="plus" size={18} />
      </button>
      <button
        class="icon"
        onclick={() => editor.deleteSelection()}
        aria-label="Delete selection (Del)"
        title="Delete (Del)"
      >
        <Icon name="trash" size={18} />
      </button>
      <button class="icon" onclick={() => editor.select([], 'replace')} aria-label="Clear selection (Esc)">
        <Icon name="close" size={18} />
      </button>
    </header>
    <div class="body">
      {#if one?.kind === 'primitive' && one.p.kind === 'segment'}
        {@const p = one.p}
        {@const len = Math.hypot(p.end.x - p.start.x, p.end.y - p.start.y)}
        <label class="row">
          <span>Length</span>
          {#key p}
            {@const was = fieldValue(p.typedLength ?? len)}
            <input
              type="text"
              inputmode="decimal"
              class="num"
              value={was}
              onchange={(e) => commitLength(e, was, (m) => editor.setSegmentLength(p.id, m))}
              onkeydown={onKey}
              data-testid="length-input"
            />
          {/key}
          <span class="unit">{u.length}</span>
        </label>
        <dl class="num">
          <dt>Δx</dt>
          <dd>{L(p.end.x - p.start.x)}</dd>
          <dt>Δy</dt>
          <dd>{L(p.end.y - p.start.y)}</dd>
          <dt>Angle</dt>
          <dd>{A(Math.atan2(p.end.y - p.start.y, p.end.x - p.start.x))}</dd>
          {#if p.typedLength !== undefined}<dt>Typed</dt>
            <dd>exact</dd>{/if}
        </dl>
      {:else if one?.kind === 'primitive' && (one.p.kind === 'circle' || one.p.kind === 'arc')}
        {@const p = one.p}
        <label class="row">
          <span>Radius</span>
          {#key p}
            {@const was = fieldValue(p.radius)}
            <input
              type="text"
              inputmode="decimal"
              class="num"
              value={was}
              onchange={(e) => commitLength(e, was, (m) => editor.setRadius(p.id, m))}
              onkeydown={onKey}
            />
          {/key}
          <span class="unit">{u.length}</span>
        </label>
        <dl class="num">
          <dt>Diameter</dt>
          <dd>{L(2 * p.radius)}</dd>
          {#if p.kind === 'arc'}
            <dt>Sweep</dt>
            <dd>{A(p.sweepAngle)}</dd>
            <dt>Arc length</dt>
            <dd>{L(Math.abs(p.sweepAngle) * p.radius)}</dd>
          {/if}
        </dl>
      {:else if one?.kind === 'stroke'}
        {@const c = strokeChord(one.s)}
        <dl class="num">
          {#if c}
            <dt>Chord</dt>
            <dd>{L(Math.hypot(c.end.x - c.start.x, c.end.y - c.start.y))}</dd>
          {/if}
          <dt>Samples</dt>
          <dd>{sampleCount(one.s)}</dd>
          <dt>Input</dt>
          <dd>{one.s.pointerType ?? '—'}</dd>
        </dl>
      {:else if one?.kind === 'part'}
        {@const b = one.b}
        <button class="primary move" onclick={() => onsweep(b.id)} data-testid="sweep">
          <Icon name="play" size={18} />Make it move…
        </button>
        <label class="row">
          <span>Name</span>
          {#key b.name}<input
              type="text"
              value={b.name}
              onchange={(e) => editor.renameBody(b.id, (e.currentTarget as HTMLInputElement).value)}
              onkeydown={onKey}
            />{/key}
        </label>
        {@const exact = d.sketch.primitives.filter(
          (x) => x.ownerBodyId === b.id && (x.kind === 'segment' || x.kind === 'circle' || x.kind === 'arc'),
        )}
        {#if exact.length}
          <details class="dims" open={exact.length <= 4}>
            <summary class="label">Size</summary>
            {#each exact as g, i (g.id)}
              <label class="row">
                <span>
                  {g.kind === 'segment' ? 'Line' : g.kind === 'circle' ? 'Circle Ø' : 'Arc Ø'}
                  {exact.filter((x) => x.kind === g.kind).length > 1
                    ? ` ${exact.slice(0, i + 1).filter((x) => x.kind === g.kind).length}`
                    : ''}
                </span>
                {#key g}
                  {@const was = fieldValue(
                    g.kind === 'segment'
                      ? (g.typedLength ?? Math.hypot(g.end.x - g.start.x, g.end.y - g.start.y))
                      : g.kind === 'circle' || g.kind === 'arc'
                        ? 2 * g.radius
                        : 0,
                  )}
                  <input
                    type="text"
                    inputmode="decimal"
                    class="num"
                    value={was}
                    onchange={(e) =>
                      commitLength(e, was, (m) =>
                        editor.resizeGeometry(g.id, g.kind === 'segment' ? { length: m } : { radius: m / 2 }),
                      )}
                    onkeydown={onKey}
                    data-testid="dimension-input"
                  />
                {/key}
                <span class="unit">{u.length}</span>
              </label>
            {/each}
          </details>
        {/if}
        {@const shafts = sharedShafts(d, b.id)}
        {#if shafts.length}
          <div class="shafts" data-testid="shared-shafts">
            <span class="label">On the same shaft</span>
            {#each shafts as sh (sh.other)}
              {@const o = d.model.bodies.find((x) => x.id === sh.other)}
              <div class="shaft">
                <span>{o?.name ?? 'Part'} · {bodyLayer(d, sh.other)?.name ?? ''}</span>
                {#if sh.joined === 'fixed'}
                  <span class="hint">turns with it</span>
                {:else if sh.joined === 'revolute'}
                  <span class="hint">turns freely on it</span>
                {:else}
                  <button
                    onclick={() => editor.joinShaft(b.id, sh.other, sh.at, 'fixed')}
                    data-testid="shaft-weld"
                  >
                    Turn together
                  </button>
                  <button
                    onclick={() => editor.joinShaft(b.id, sh.other, sh.at, 'revolute')}
                    data-testid="shaft-pin"
                  >
                    Turn freely
                  </button>
                {/if}
              </div>
            {/each}
          </div>
        {/if}
        <span class="label">Position</span>
        <dl class="num">
          <dt>Origin</dt>
          <dd>{L(b.pose.x)}, {L(b.pose.y)}</dd>
          <dt>Angle</dt>
          <dd>{A(b.pose.theta)}</dd>
        </dl>
        <div class="row">
          <span>Move by</span>
          <input
            type="text"
            inputmode="decimal"
            class="num short"
            bind:value={moveX}
            aria-label="Move by x"
            onkeydown={onKey}
          />
          <input
            type="text"
            inputmode="decimal"
            class="num short"
            bind:value={moveY}
            aria-label="Move by y"
            onkeydown={onKey}
          />
          <button onclick={() => moveBy(b.id)} data-testid="move-by"> Move </button>
        </div>
        <div class="row">
          <span>Rotate by</span>
          <input
            type="text"
            inputmode="decimal"
            class="num short"
            bind:value={turn}
            aria-label="Rotate by degrees"
            onkeydown={onKey}
          />
          <span class="unit">°</span>
          <button onclick={() => rotateBy(b.id)} data-testid="rotate-by">Rotate</button>
        </div>
        <p class="hint">
          {#if editor.mechanism.isJointed(editor.doc, b.id)}
            Moves and turns through the mechanism{editor.mechanismPivot(b.id) ? ', about its pin' : ''}: the
            joined parts follow.
          {:else}
            Rotates about {editor.pivots.has(b.id) ? 'the pivot you set' : 'the part’s centre'}. Drag the
            round handle to rotate by hand.
          {/if}
        </p>
        {@const joints = mechanismJointsOf(editor.doc, b.id)}
        {@const labels = jointLabels(editor.doc, joints, b.id)}
        <div class="joints" data-testid="part-joints">
          <span class="label">Joints</span>
          {#if joints.length}
            <ul class="group">
              {#each joints as j (j.id)}
                {@const driver = editor.doc.model.drivers.find((x) => x.jointId === j.id)}
                {@const motion = driver && editor.doc.studies.find((st) => st.driverIds.includes(driver.id))}
                <li>
                  <span>{labels.get(j.id)}</span>
                  {#if isDrivable(j)}
                    <button
                      class="mini"
                      class:on={editor.rangeDial?.jointId === j.id}
                      onclick={() => editor.openRangeDial(j.id)}
                      data-testid="joint-range"
                    >
                      {j.limits ? 'Range ✓' : 'Range'}
                    </button>
                  {/if}
                  {#if motion}
                    <button
                      class="mini"
                      onclick={() => editor.openStudy(motion.id)}
                      data-testid="open-motion"
                    >
                      Driven ▸
                    </button>
                  {/if}
                  {#if !driver}
                    {#each jointSwitches(j) as to (to)}
                      <button
                        class="mini"
                        onclick={() => editor.switchJoint(j.id, to)}
                        title={SWITCH_TITLE[to]}
                        data-testid="switch-joint"
                      >
                        {SWITCH_LABEL[to]}
                      </button>
                    {/each}
                  {/if}
                  {#if driver}
                    <button
                      class="mini"
                      onclick={() => editor.undriveJoint(j.id)}
                      aria-label="Stop driving: {labels.get(j.id)}"
                      data-testid="undrive-joint"
                    >
                      Stop drive
                    </button>
                  {:else if isDrivable(j)}
                    <button class="mini" onclick={() => editor.driveJoint(j.id)} data-testid="drive-joint">
                      Drive
                    </button>
                  {/if}
                  <button
                    class="icon"
                    onclick={() => editor.deleteJoint(j.id)}
                    aria-label="Delete joint: {labels.get(j.id)}"
                  >
                    <Icon name="trash" size={16} />
                  </button>
                </li>
              {/each}
            </ul>
          {:else}
            <span class="hint">None. Use the Joint tool (J), or fix the part to the ground.</span>
          {/if}
        </div>
        <span class="label">Actions</span>
        <div class="group list">
          <button onclick={() => editor.groundPart(b.id)} data-testid="fix-to-ground">
            <Icon name="ground" size={18} /><span>Fix to the ground</span>
          </button>
          <button onclick={() => editor.duplicatePart(b.id)} data-testid="duplicate-part">
            <Icon name="copy" size={18} /><span>Duplicate</span>
          </button>
          <button onclick={() => editor.pickPivot(b.id)}>
            <Icon name="pick" size={18} /><span>Set pivot</span>
          </button>
          <button onclick={() => editor.dissolvePart(b.id)}>
            <Icon name="part" size={18} /><span>Ungroup</span>
          </button>
          <button class="danger" onclick={() => editor.deleteSelection()}>
            <Icon name="trash" size={18} /><span>Delete part</span>
          </button>
        </div>
      {:else if one?.kind === 'note'}
        {@const a = one.a}
        <label class="row note">
          <span>Text</span>
          {#key a.text}<textarea
              rows="3"
              maxlength="500"
              value={a.text}
              onchange={(e) => editor.setNoteText(a.id, (e.currentTarget as HTMLTextAreaElement).value)}
              onkeydown={(e) => e.stopPropagation()}
              data-testid="note-text"></textarea>{/key}
        </label>
        <p class="hint">
          {a.ownerBodyId
            ? `On ${editor.doc.model.bodies.find((b) => b.id === a.ownerBodyId)?.name ?? 'a part'}: it moves with the part.`
            : 'On the sheet.'}
        </p>
      {:else if one?.kind === 'measurement'}
        {@const m = one.m}
        {@const ev = editor.evaluated.get(m.id)}
        <label class="row">
          <span>Name</span>
          {#key m.name}<input
              type="text"
              value={m.name}
              onchange={(e) =>
                editor.updateMeasurement({
                  ...m,
                  name: (e.currentTarget as HTMLInputElement).value.slice(0, 100) || m.name,
                })}
              onkeydown={onKey}
            />{/key}
        </label>
        {#if ev?.broken}
          <p class="broken" role="status">Broken: {ev.reason}. Reattach it to new points, or delete it.</p>
        {:else if ev?.value && m.id === scaleDimId && ev.value.kind === 'distance'}
          <label class="row" data-testid="scale-dimension">
            <span>Scale length</span>
            {#key ev.value.value}
              {@const was = String(Number(metresToUnit(ev.value.value, u.length).toFixed(4)))}
              <input
                type="text"
                inputmode="decimal"
                class="num short"
                value={was}
                onchange={(e) => commitLength(e, was, (m) => editor.setScaleDimension(m))}
                onkeydown={onKey}
                aria-label="Scale dimension length"
                data-testid="scale-length"
              />{/key}
            <span class="unit">{u.length}</span>
          </label>
          <p class="hint">
            This dimension sets the scale. Change its length to rescale the whole sheet (undoable).
          </p>
        {:else if ev?.value}
          <p
            class="value num"
            class:fail={ev.status === 'fail'}
            class:pass={ev.status === 'pass'}
            data-testid="measurement-value"
          >
            {#if ev.value.kind === 'delta'}Δx {L(ev.value.dx)} · Δy {L(ev.value.dy)}
            {:else if ev.value.kind === 'position'}x {L(ev.value.x)} · y {L(ev.value.y)}
            {:else if ev.value.kind === 'angle'}{A(ev.value.value)}
            {:else if ev.value.kind === 'clearance'}{ev.value.result.overlap ? 'Overlap' : L(ev.value.value)}
            {:else}{L(ev.value.value)}{/if}
            {#if ev.status}<span class="badge">
                {ev.status === 'pass' ? '✓ meets target' : '✕ misses target'}
              </span>{/if}
          </p>
          {#if ev.value.kind === 'clearance'}
            <p class="hint">
              Measured between centrelines; freehand strokes simplified to {L(
                m.kind === 'clearance' ? m.strokeTolerance : 0,
              )}{ev.value.result.usedStrokes ? '' : ' (not used: no strokes)'}.
            </p>
          {/if}
        {:else if ev?.reason}
          <p class="hint">{ev.reason}</p>
        {/if}
        {#if m.kind !== 'delta' && m.kind !== 'position'}
          <div class="row">
            <span>Target</span>
            <select
              value={m.target?.op ?? ''}
              onchange={(e) => setTarget(m, { op: (e.currentTarget as HTMLSelectElement).value })}
              aria-label="Target condition"
              data-testid="target-op"
            >
              <option value="">none</option>
              <option value=">=">at least</option>
              <option value="<=">at most</option>
              <option value="==">equal to</option>
            </select>
            {#if m.target}
              {#key m.target}
                {@const was = String(Number(toDisplay(m, m.target.value).toFixed(4)))}
                <input
                  type="text"
                  inputmode="decimal"
                  class="num short"
                  value={was}
                  onchange={(e) =>
                    applyTyped(say, e.currentTarget, was, (v) => setTarget(m, { value: fromDisplay(m, v) }))}
                  onkeydown={onKey}
                  aria-label="Target value"
                  data-testid="target-value"
                />
              {/key}
              <span class="unit">{targetUnit(m)}</span>
            {/if}
          </div>
          {#if m.target}
            <label class="row">
              <span>± tolerance</span>
              {#key m.target}
                {@const was = String(Number(toDisplay(m, m.target.tolerance ?? 0).toFixed(4)))}
                <input
                  type="text"
                  inputmode="decimal"
                  class="num short"
                  value={was}
                  onchange={(e) =>
                    applyTyped(
                      say,
                      e.currentTarget,
                      was,
                      (v) => setTarget(m, { tolerance: fromDisplay(m, v) }),
                      (v) => (v < 0 ? 'A tolerance cannot be negative.' : null),
                    )}
                  onkeydown={onKey}
                />
              {/key}
              <span class="unit">{targetUnit(m)}</span>
            </label>
          {/if}
        {/if}
        <label class="check">
          <input
            type="checkbox"
            checked={!!m.hidden}
            onchange={(e) =>
              editor.updateMeasurement({ ...m, hidden: (e.currentTarget as HTMLInputElement).checked })}
          /> Hide on the drawing
        </label>
        <div class="actions"><button onclick={() => editor.reattach(m)}>Reattach…</button></div>
      {:else if one?.kind === 'underlay'}
        {@const img = one.u}
        <label class="row">
          <span>Opacity</span>
          <input
            type="range"
            min="0.05"
            max="1"
            step="0.05"
            value={img.opacity}
            onchange={(e) => editor.updateUnderlay({ ...img, opacity: Number(e.currentTarget.value) })}
            aria-label="Image opacity"
          />
        </label>
        <label class="row">
          <span>Rotation</span>
          {#key img.transform.theta}
            {@const was = String(Number(((img.transform.theta * 180) / Math.PI).toFixed(2)))}
            <input
              type="text"
              inputmode="decimal"
              class="num short"
              value={was}
              onchange={(e) =>
                applyTyped(say, e.currentTarget, was, (deg) =>
                  editor.updateUnderlay(
                    { ...img, transform: { ...img.transform, theta: (deg * Math.PI) / 180 } },
                    'Rotate image',
                  ),
                )}
              data-testid="image-rotation"
              onkeydown={onKey}
            />
          {/key}
          <span class="unit">°</span>
        </label>
        <label class="check">
          <input
            type="checkbox"
            checked={img.locked}
            onchange={(e) =>
              editor.updateUnderlay({ ...img, locked: (e.currentTarget as HTMLInputElement).checked })}
          /> Locked (cannot be dragged)
        </label>
        <label class="check">
          <input
            type="checkbox"
            checked={img.hidden}
            onchange={(e) =>
              editor.updateUnderlay({ ...img, hidden: (e.currentTarget as HTMLInputElement).checked })}
          /> Hidden
        </label>
        <p class="hint">
          {img.calibrated ? 'Calibrated: shown at true size.' : 'Not calibrated: scaled with the sketch.'}
        </p>
        <div class="actions">
          <button onclick={() => editor.calibrateImage(img.id)} data-testid="calibrate-image">
            Calibrate image…
          </button>
        </div>
      {/if}

      {#if looseCount > 0}
        <div class="actions">
          <button class="primary" onclick={() => editor.makePart()} data-testid="make-part">
            {makeLabel}
          </button>
        </div>
      {/if}
    </div>
  </section>
{/if}

<style>
  .handle,
  .quick {
    display: none;
  }
  .collapsed .titles {
    min-width: 0;
  }
  .inspector {
    width: 320px;
    max-width: calc(100vw - 16px);
    max-height: 100%;
    overflow: auto;
    padding: 12px 14px 14px;
    background: var(--paper-raised);
    border: 1px solid var(--rule);
    border-radius: 20px;
    box-shadow: var(--shadow-2);
    font-size: var(--text-sm);
  }
  header {
    display: flex;
    align-items: center;
    gap: 2px;
  }
  .titles {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }
  h2 {
    margin: 0;
    font-size: var(--text-lg);
    font-weight: 700;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .summary {
    color: var(--ink-3);
    font-size: 12.5px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .icon {
    min-width: 40px;
    min-height: 40px;
    padding: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border: 0;
    border-radius: 50%;
    background: transparent;
  }
  .icon:hover {
    background: var(--paper-sunk);
  }
  .icon.on {
    color: var(--sheet);
    background: var(--ink);
  }
  .move {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    width: 100%;
    min-height: 46px;
    margin: 10px 0 4px;
    font-size: var(--text-md);
    font-weight: 600;
  }
  .label {
    display: block;
    margin: 14px 2px 6px;
    font-size: 11.5px;
    font-weight: 600;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--ink-3);
  }
  .row {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 6px 0;
  }
  .row > span:first-child {
    width: 74px;
    flex: none;
    color: var(--ink-3);
  }
  input[type='text'],
  select,
  textarea {
    flex: 1;
    min-width: 0;
    min-height: 40px;
    padding: 0 10px;
    font-size: 16px;
    border: 1px solid var(--rule);
    border-radius: var(--radius-sm);
    background: var(--card);
    color: var(--ink);
  }
  textarea {
    padding: 8px 10px;
  }
  input[type='text']:focus,
  select:focus,
  textarea:focus {
    border-color: var(--ink);
    outline: none;
  }
  input.short {
    flex: 0 1 76px;
  }
  input[type='range'] {
    flex: 1;
    accent-color: var(--ink);
  }
  .unit {
    color: var(--ink-3);
  }
  .row button {
    min-height: 40px;
    padding: 0 12px;
  }
  dl {
    display: grid;
    grid-template-columns: max-content 1fr;
    gap: 4px 12px;
    margin: 4px 0 0;
    padding: 8px 12px;
    border-radius: var(--radius-sm);
    background: var(--paper);
  }
  dt {
    color: var(--ink-3);
  }
  dd {
    margin: 0;
    text-align: right;
  }
  .group {
    list-style: none;
    margin: 0;
    padding: 0;
    background: var(--card);
    border: 1px solid var(--rule);
    border-radius: 12px;
    overflow: hidden;
  }
  .joints .group li {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    min-height: 46px;
    padding: 4px 6px 4px 12px;
    border-top: 1px solid var(--rule-soft);
  }
  .joints .group li:first-child {
    border-top: 0;
  }
  /* The joint's name and its delete button share the first line; the rest wraps below. */
  .joints li > span {
    flex: 1 1 calc(100% - 52px);
  }
  .joints li > .icon {
    order: 1;
  }
  .joints li > .mini {
    order: 2;
  }
  .list button {
    display: flex;
    align-items: center;
    gap: 12px;
    width: 100%;
    min-height: 46px;
    padding: 0 12px;
    border: 0;
    border-top: 1px solid var(--rule-soft);
    border-radius: 0;
    background: transparent;
    text-align: left;
    font-size: var(--text-md);
  }
  .list button:first-child {
    border-top: 0;
  }
  .list button:hover {
    background: var(--paper-raised);
  }
  .list .danger {
    color: var(--warn);
  }
  .mini {
    min-height: 34px;
    padding: 0 10px;
    font-size: 12.5px;
  }
  .mini.on {
    background: var(--paper-sunk);
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-top: 10px;
  }
  .actions button {
    min-height: 42px;
  }
  .shafts {
    display: grid;
    gap: 6px;
  }
  .shaft {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }
  .shaft > span:first-child {
    flex: 1 1 auto;
  }
  .dims summary {
    cursor: pointer;
  }
  .hint {
    margin: 6px 2px;
    color: var(--ink-3);
    font-size: 12px;
    line-height: 1.4;
  }
  .value {
    margin: 8px 0;
    font-size: var(--text-lg);
    font-weight: 600;
    color: var(--ink);
  }
  .value.pass {
    color: var(--ok);
  }
  .value.fail {
    color: var(--warn);
  }
  .badge {
    display: block;
    font-size: var(--text-xs);
    font-weight: 600;
  }
  .broken {
    margin: 6px 0;
    color: var(--warn);
  }
  .check {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 40px;
  }
  .check input {
    width: 20px;
    height: 20px;
    accent-color: var(--ink);
  }
  /* Collapsed (phones by default, wide screens when folded): one row. */
  .collapsed .body {
    display: none;
  }
  .collapsed {
    overflow: hidden;
  }
  .collapsed .quick {
    display: inline-flex;
    align-items: center;
    min-height: 40px;
    padding: 0 12px;
    white-space: nowrap;
  }
  /* Phones: a bottom sheet with a grab handle. */
  @media (max-width: 719px) {
    .inspector {
      width: 100%;
      max-width: none;
      max-height: 60dvh;
      padding-top: 0;
      border-radius: 22px;
    }
    .handle {
      display: flex;
      justify-content: center;
      align-items: center;
      width: 100%;
      min-height: 22px;
      padding: 0;
      border: 0;
      background: transparent;
      touch-action: none;
      cursor: grab;
    }
    .grip {
      width: 40px;
      height: 5px;
      border-radius: 3px;
      background: var(--rule-strong);
    }
    .collapsed header {
      touch-action: none;
      cursor: grab;
    }
    /* Out of the way while a part or the mechanism is dragged. */
    .dragging {
      visibility: hidden;
    }
  }
</style>
