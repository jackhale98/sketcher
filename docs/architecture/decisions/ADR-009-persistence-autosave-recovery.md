# ADR-009: Persistence, autosave and recovery

**Status:** Accepted — implemented in M1 (`apps/web/src/lib/persist/db.ts`, `packages/app-core/src/autosave.ts`) · **Date:** 2026-12-14

## Decision

- IndexedDB via Dexie: tables `documents` (current document JSON + metadata), `blobs` (underlay images), `snapshots` (recovery ring buffer, last 5 per document).
- Autosave debounced ~1 s after the last committed command; explicit flush on `visibilitychange` (hidden) and `pagehide`. A stroke in progress at that moment is committed first (ADR-006).
- On start: if a snapshot is newer than the saved document, offer recovery.
- Snapshots: at most one per 2 minutes per document, last 5 kept. On load the document is validated (schema + integrity); if it fails, the raw copy goes to a `quarantine` table untouched, the newest valid snapshot is opened, and the user is told.
- When IndexedDB is unavailable (some private modes, sandboxed previews), the app still runs and says plainly in the status bar that nothing is saved.
- `navigator.storage.persist()` is requested after the first save; quota errors and failed writes are surfaced in the status line, never swallowed.
- Solver caches are not persisted (§12).

## Revisit if

Dexie's maintenance status changes (dependency register), or the Supernote wrapper (ADR-010) needs native storage.
