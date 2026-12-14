# ADR-012: License and dependency policy

**Status:** Proposed — the owner chooses the license before the first public push · **Date:** 2026-12-14

## License options

| Option                                            | Effect                                 | Fit                                                                |
| ------------------------------------------------- | -------------------------------------- | ------------------------------------------------------------------ |
| **MIT OR Apache-2.0** (dual, Rust ecosystem norm) | Permissive; Apache adds a patent grant | Maximises reuse of the solver crate; anyone can ship closed forks  |
| MPL-2.0                                           | File-level copyleft                    | Improvements to our files stay open; can be embedded in other apps |
| GPL-3.0 / AGPL-3.0                                | Strong copyleft                        | Keeps all derivatives open; discourages commercial embedding       |

**Recommendation:** MIT OR Apache-2.0, unless keeping forks open matters more to the owner than adoption, in which case MPL-2.0. All current dependencies are compatible with every option above (see the dependency register). Note that `nalgebra`, `simba` and `approx` are Apache-2.0 only: compatible with all three options, but they would rule out GPL-2.0-only.

## Dependency policy

- Before adding a dependency: record purpose, version, license, maintenance status, bundle/binary impact, and why a small local implementation is insufficient in [dependencies.md](../dependencies.md). Adding, removing or replacing one is a stop-and-ask trigger.
- Pin exact versions for build tooling that affects outputs (wasm-bindgen = 0.2.130 in Cargo and CLI, binaryen, Playwright). Lockfiles (`pnpm-lock.yaml`, `Cargo.lock`) are committed.
- No archived or unmaintained tools. wasm-pack is not used per plan §7.3 (its status is noted in the register). No runtime network dependencies (no CDNs, fonts or telemetry).
- Spike-only dependencies live in the spike's package and never reach app bundles (enforced by `check:boundaries`).
