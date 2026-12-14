# ADR-004: Analytic vs numerical Jacobians

**Status:** Accepted · **Date:** 2026-12-14

## Decision

Every constraint provides an **analytic** Jacobian and analytic input-derivative terms (Φ_s, Φ_qs, Φ_ss, and the γ term for acceleration). Finite differences are used **only in tests**: central differences (h = 1e-6) must match the analytic Jacobian within `1e-7·(1 + |J|)` across random configurations (proptest). New constraint kinds are not merged without that test, a residual test and a fixture.

## Why

Analytic derivatives are exact, cheap, and required for acceleration analysis (§9.1). Numerical Jacobians in the runtime would blur singularity detection and slow drag solving.

## Trade-offs

More code per constraint; mitigated by the test template in `crates/kinematics-core/tests/constraints.rs`. Automatic differentiation was considered and rejected for now: a dependency and compile-time cost for a small constraint set.

## Evidence (M3)

Every primitive equation (coincident point, relative angle, point-on-line projection, gear ratio) and therefore every joint and driver kind has analytic Φ_q, Φ_s and γ. `crates/kinematics-core/tests/derivatives.rs` checks them against central differences on 200 random configurations of a model containing every joint kind with ground on either side: Jacobian within `1e-7·(1 + |J|)`, γ within `1e-6·(1 + |γ|)`, Φ_s exactly. Φ_qs = 0 for all primitives (none mixes q and s).

## Revisit if

The constraint set grows beyond ~10 kinds or includes expression-defined constraints.
