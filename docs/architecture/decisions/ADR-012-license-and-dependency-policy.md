# ADR-012: License and dependency policy

**Status:** Accepted (owner, 2026-12-16): AGPL-3.0-or-later · **Date:** 2026-12-14

## License options

| Option                                            | Effect                                 | Fit                                                                |
| ------------------------------------------------- | -------------------------------------- | ------------------------------------------------------------------ |
| **MIT OR Apache-2.0** (dual, Rust ecosystem norm) | Permissive; Apache adds a patent grant | Maximises reuse of the solver crate; anyone can ship closed forks  |
| MPL-2.0                                           | File-level copyleft                    | Improvements to our files stay open; can be embedded in other apps |
| GPL-3.0 / AGPL-3.0                                | Strong copyleft                        | Keeps all derivatives open; discourages commercial embedding       |

**Recommendation:** MIT OR Apache-2.0, unless keeping forks open matters more to the owner than adoption, in which case MPL-2.0. All current dependencies are compatible with every option above (see the dependency register). Note that `nalgebra`, `simba` and `approx` are Apache-2.0 only: compatible with all three options, but they would rule out GPL-2.0-only.

## Decision

**AGPL-3.0-or-later** (owner, 2026-12-16: "I don't want a closed version shipped"). The recommendation above assumed adoption came first; the owner's aim is that no closed version can ship, which takes a strong copyleft. The Affero GPL rather than the GPL because the app is mainly used as a website: the GPL would let a modified copy be hosted without sharing its source, the AGPL does not (section 13).

Consequences:

- `LICENSE` holds the license text; every package.json and the Cargo workspace say `AGPL-3.0-or-later`.
- The app links to its source (Settings → About → Source code), as section 13 asks of anything users reach over a network; the landing page says the same. The Supernote app shows the same web app, so the same link.
- All current dependencies are compatible (MIT, BSD, ISC, Apache-2.0: Apache-2.0 is compatible with GPLv3 and AGPLv3). New dependencies must be too; GPL-2.0-only code cannot be added.
- The landing page's font stays under the SIL Open Font License, and the CI-only PDF and SVG readers (poppler, librsvg) do not ship.

## Dependency policy

- Before adding a dependency: record purpose, version, license, maintenance status, bundle/binary impact, and why a small local implementation is insufficient in [dependencies.md](../dependencies.md). Adding, removing or replacing one is a stop-and-ask trigger.
- Pin exact versions for build tooling that affects outputs (wasm-bindgen = 0.2.130 in Cargo and CLI, binaryen, Playwright). Lockfiles (`pnpm-lock.yaml`, `Cargo.lock`) are committed.
- No archived or unmaintained tools. wasm-pack is not used per plan §7.3 (its status is noted in the register). No runtime network dependencies (no CDNs, fonts or telemetry).
- Spike-only dependencies live in the spike's package and never reach app bundles (enforced by `check:boundaries`).
