# ADR-006: Input semantics for mouse, touch and stylus

**Status:** Accepted — implemented in M1 (`packages/app-core/src/input.ts`, unit tests, and E2E tests for palm, finger, pinch and cancel). Changing input semantics is a stop-and-ask trigger. · **Date:** 2026-12-14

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

## Evidence to collect at G0

The `/ink-test/` page records pointer types, sample rates, coalesced counts, pressure, palm events during pen contact, cancels and input-to-frame time on each device.

## Revisit if

The Supernote browser reports pen as `touch`, or does not deliver coalesced events (then pen detection needs heuristics, recorded in ADR-010).
