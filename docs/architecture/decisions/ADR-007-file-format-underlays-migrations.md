# ADR-007: Project file format, underlay storage and migration policy

**Status:** Accepted · **Date:** 2026-12-14

## Decision

- A project is one JSON document conforming to `project.v1.schema.json`, `schemaVersion: 1`.
- **In the app**, underlay images are stored as blobs in IndexedDB and referenced by `source: {kind: "blob", blobId}`.
- **Exported files** are a single self-contained JSON file (`*.mechsketch.json`) with underlays embedded as base64 (`source: {kind: "embedded"}`). One file is easier to share, back up and diff than a zip. Import converts embedded images back to blobs.
- **Migrations:** each schema version bump ships a pure function `migrate_vN_to_vN+1(doc)` with tests on stored examples of the older version. Loading runs migrations in order, then validates. A failed migration leaves the stored original untouched and offers a raw export (§12).
- Files are written with stable key order (`schemaVersion` first, then alphabetical) and 2-space indentation so they diff well. Exported files record `exportedBy` (ADR-011).
- Import opens the file as a sketch of its own. If a sketch with the same id is already stored, the file opens as a copy with a new id and "(copy)" in its title. An underlay whose image cannot be read at export is left out and named to the user, never written with a dangling reference.

## Implementation (M8, 2026-12-16)

- `loadDocument(raw)` in `@mechsketch/schema` is the one way in: `migrateDocument` (the runner over `MIGRATIONS`, never modifying its input), then validation. Project files, stored sketches, their snapshots and library previews all load through it.
- A stored sketch that cannot be opened (damaged, or saved by a newer app) is kept as it was in the quarantine store; an earlier snapshot or a new sketch opens instead, with a notice saying which. The sketch list shows kept copies under "Could not be opened", with Save copy (the raw document as a file) and Discard.
- `packages/schema/test/fixtures/v1/` holds frozen version 1 files (the schema examples and the eleven hand-drawn samples); `test/schema-lock.json` holds each released schema's sha256. The test suite fails if a released schema changes, if a version lacks its migration or its stored files, or if any stored file of any version does not migrate and validate.

## Trade-offs

Base64 inflates images by ~33% and large photos make large files. Accepted for the MVP.

## Revisit if

Exports routinely exceed ~20 MB: then add a `.mechsketch.zip` package (JSON + image files) alongside, not instead.
