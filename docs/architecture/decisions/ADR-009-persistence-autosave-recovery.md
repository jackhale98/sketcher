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

## Amendment 2026-12-22 (owner-approved): closing pages, several windows, repairs

- **Autosave** also saves at least every 5 s while edits keep coming, and tries a failed save again by itself (after 2 s, doubling up to 60 s). A sketch with changes that cannot be saved is not left for another one, and the browser asks before the page is closed.
- **Closing pages:** a normal save takes several steps, which a page going away may not live to finish. On `visibilitychange` (hidden) and `pagehide` the unsaved document is also left in one write, twice: to `meta` (`leaving:<window>`, committed at once), and to `localStorage`, because WebKit drops what a closing page writes to IndexedDB (seen in CI). `localStorage` holds a few MB, so there the strokes already saved are only named by id. In Safari a last-second change to nearly all the ink of a very large sketch may therefore not fit; the last normal save then stands. The next start puts it in place, or beside the stored sketch as a copy if that has been saved by another window since. The normal save removes both.
- **Several windows:** each stored sketch counts its saves (`rev`; a row without one counts as 0, so no database version change). A save from a window that has not seen the latest one is refused instead of overwriting it. Windows tell each other of saves over a `BroadcastChannel` and look again when they become visible:
  - A window with nothing unsaved shows the newer version. Its undo history starts again.
  - A window with changes of its own goes on as a copy ("(copy)"), keeping its undo history.
  - A sketch deleted elsewhere while this window has changes to it is saved again. Restoring the deleted one then gives a second sketch, "(restored)".
  - Nothing is merged.
- **Repair before recovery:** a stored document that fails validation only through settings that can be dropped or reset safely (a reference left by a delete, a value that is not a number, a name past its limit) is repaired on load, and the user is told what was changed. Ink is never touched. Anything else goes to quarantine and snapshot recovery as before; the same damaged copy is quarantined once.
- **Edits are checked** before they become the document, so one that could not be opened again is refused with the reason.
