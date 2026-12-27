# ADR-006: Input semantics for mouse, touch and stylus

**Status:** Accepted — implemented in M1 (`packages/app-core/src/input.ts`, unit tests, and E2E tests for palm, finger, pinch and cancel). Changing input semantics is a stop-and-ask trigger. · **Date:** 2026-12-14 · **Amended:** 2026-12-27 (palm and pinch rules, owner-approved)

## Decision (as plan §5.2, made precise)

- Pointer Events only. `touch-action: none` on the canvas; `setPointerCapture` per drawing pointer.
- **Mouse:** primary button acts with the current tool; middle-drag or Space+drag pans; wheel zooms about the cursor (`zoomAbout`), ctrl/⌘+wheel and trackpad pinch likewise.
- **Touch:** with a drawing tool active, one finger draws _until a pen has been seen this session_; after that, one finger pans and only the pen draws. Two fingers always pan/zoom. A setting overrides ("finger draws: auto / always / never").
- **Stylus:** prioritised. While any pen pointer is down, touch pointers are ignored (palm rejection) and counted for diagnostics.
- **Pressure:** used only when the device reports values other than the defaults (0.5 while down, 0); never required.
- **Samples:** read `getCoalescedEvents()` when available; raw samples are stored, smoothing is render-only. Predicted events may be drawn for latency hiding but are never stored.
- **Robustness:** `pointercancel`, `lostpointercapture`, `visibilitychange` (hidden) and orientation change end the stroke and **commit what was captured** as one undo step — never drop it.

## Details fixed during implementation

- A second finger arriving within 300 ms of a finger stroke's start discards that stroke (it was the start of a pinch); an older stroke is committed first.
- When one finger pans, a quick tap (≤ 8 px, ≤ 350 ms) still reaches tools that act on taps (select, set scale).
- After a pinch, the remaining finger pans; it never becomes a stroke or a tap.
- Holding Alt while drawing disables snapping for that gesture.

## Palm and pinch rules (amended 2026-12-27, after the owner's iPad test)

- **Near the pen:** touches while the pen is down, hovering, or lifted under 600 ms ago are the hand. In browsers, two fingers landing within 250 ms of each other still pinch while the pen hovers or was just lifted, once one of them moves 12 px; a third contact before that makes them the hand again. The Supernote app leaves this out, because the hand lands there while the pen hovers.
- **Contact width:** once a pen has been seen, a contact wider than 90 px (CSS) is a palm; 32 px in the Supernote app. Safari on iPad reports a fingertip as 42–83 px wide, twice `UITouch.majorRadius`.
- **Resting hand:** the view follows a finger only after 8 px of movement, and a pinch after 4 px.
- **A hand that lands before the pen leaves nothing:** a finger stroke started under 600 ms before the pen lands is discarded (an older one is committed), and a pan or zoom that began under 600 ms before it is undone, unless those fingers were already lifted.
- **Touch events:** the drawing prevents the default of `touchstart` and `touchmove`, so Scribble and Safari's own gestures do not take pen strokes. Input is still read from Pointer Events only.
- **Pressure** may start at 0 or 0.5 and turn real later in the stroke; the values reported so far are then kept.

## Evidence to collect at G0

The `/ink-test/` page records pointer types, sample rates, coalesced counts, pressure, palm events during pen contact, cancels and input-to-frame time on each device.

## Revisit if

The Supernote browser reports pen as `touch`, or does not deliver coalesced events (then pen detection needs heuristics, recorded in ADR-010).
