# ADR-008: Undo/redo command model

**Status:** Accepted — implemented in M1 (`packages/app-core/src/commands.ts`, `history.ts`) · **Date:** 2026-12-14

## Decision

- Every persistent change is a **domain command** in app-core with `apply(doc) → {doc, inverse}`; the inverse is itself a command. No DOM or framework state in commands.
- Documents are treated immutably (structural sharing); a command returns a new document. This makes undo cheap and autosave snapshots safe.
- Continuous interactions (a stroke, a drag, a slider scrub) are **transactions**: intermediate states are previews; one command is committed at the end, so each is one undo step (§8.5).
- Composite commands group dependent changes (deleting a body deletes its joints/drivers in the same step; dependent measurements become broken, not deleted).
- After every command: referential-integrity check in development builds and tests; failures are bugs, never silently repaired.
- Undo history is per session (not persisted) in the MVP.

## As implemented

Command kinds: `add`, `remove` (inverse `restore`, which reinserts at the original indices), `replacePrimitive`, `replaceParts` (title, units, scale, sketch), `calibrate` (computed at apply time; its inverse is an exact `replaceParts`) and `batch`. Commands that change the scale carry a view hint so the UI keeps content still on screen through apply, undo and redo. Tools commit one command per completed gesture. Selection and view are not undoable.

## Revisit if

Collaboration or persisted history becomes a goal (then consider an operation log / CRDT).
