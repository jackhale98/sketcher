# ADR-007: Project file format, underlay storage and migration policy

**Status:** Accepted · **Date:** 2026-12-14

## Decision

- A project is one JSON document conforming to `project.v1.schema.json`, `schemaVersion: 1`.
- **In the app**, underlay images are stored as blobs in IndexedDB and referenced by `source: {kind: "blob", blobId}`.
- **Exported files** are a single self-contained JSON file (`*.mechsketch.json`) with underlays embedded as base64 (`source: {kind: "embedded"}`). One file is easier to share, back up and diff than a zip. Import converts embedded images back to blobs.
- **Migrations:** each schema version bump ships a pure function `migrate_vN_to_vN+1(doc)` with tests on stored examples of the older version. Loading runs migrations in order, then validates. A failed migration leaves the stored original untouched and offers a raw export (§12).
- Files are written with stable key order (`schemaVersion` first, then alphabetical) and 2-space indentation so they diff well. Exported files record `exportedBy` (ADR-011).
- Import opens the file as a sketch of its own. If a sketch with the same id is already stored, the file opens as a copy with a new id and "(copy)" in its title. An underlay whose image cannot be read at export is left out and named to the user, never written with a dangling reference.

## Trade-offs

Base64 inflates images by ~33% and large photos make large files. Accepted for the MVP.

## Revisit if

Exports routinely exceed ~20 MB: then add a `.mechsketch.zip` package (JSON + image files) alongside, not instead.
