//! Primitive equations: residuals, analytic Jacobians, input-derivative and acceleration terms.
//!
//! Notation: a body pose is `(x, y, θ)`; a body-fixed point `p` has world position
//! `P = r + R(θ) p`, with `∂/∂θ [R(θ) p] = B(θ) p`, `B(θ) = [[-sin, -cos], [cos, -sin]]`,
//! and `∂²/∂θ² [R(θ) p] = −R(θ) p`. Ground has a constant pose (zero rates).
//!
//! | Primitive    | Rows | Residual Φ                                       | Used by                              |
//! |--------------|------|--------------------------------------------------|--------------------------------------|
//! | Coincident   | 2    | `P_A − P_B`                                      | revolute, fixed                      |
//! | RelAngle     | 1    | `θ_B − θ_A − c`                                  | fixed, prismatic, angle driver       |
//! | LineProj     | 1    | `W · (P_B − P_A) − c`, `W = R(θ_A) w`            | prismatic, pin-in-slot, displacement driver |
//! | Gear         | 1    | `r_A(θ_A − θ_g − θ_A0) + σ r_B(θ_B − θ_g − θ_B0)` | gear (σ = +1 external, −1 internal; θ_g = ground) |
//! | Rack         | 1    | `r(θ_A − θ_g − θ_A0) − u·(r_B − r_B0)`          | rack and pinion (ADR-014)            |
//! | PathPoint    | 2    | `r_A + R(θ_A) c(s) − P_B`                        | path joint (ADR-013)                 |
//! | PathAngle    | 1    | `θ_B − θ_A − φ(s) − c`                           | path joint, tangent orientation      |
//! | CoordEq      | 1    | `s − u_k`                                        | path driver                          |
//! | Rope         | 1    | `Σ ℓ_s + Σ r_k α_k + drum terms − L`             | rope (taut, frictionless pulleys)    |
//!
//! Rope. Stops `k = 0..n` are circles (centre `c_k` on a body, radius `r_k`, side `σ_k = ±1`,
//! `+1` counter-clockwise; anchors have `r = 0`); `ρ_k = σ_k r_k`. The straight run `s` from
//! stop `s` to `s+1` has `d = c_{s+1} − c_s`, `D = |d|`, `Δ = ρ_{s+1} − ρ_s`, length
//! `ℓ = √(D² − Δ²)` and direction `φ = ∠d − asin(Δ/D)`, unit `u`. Pulley `k` wraps
//! `α_k = σ_k(φ_k − φ_{k−1})` (mod 2π, tracked from its authored value). An end on a drum adds
//! `σ r (θ − θ0 − (φ − φ0))` (end) or `σ r (φ − φ0 − (θ − θ0))` (start), angles from the ground.
//! Because the rope is the shortest path around its pulleys, moving stop `k` by `δ` changes the
//! length by `(u_in − u_out)·δ`, so `Φ_q q' = Σ_s u_s·ḋ_s ± σ r θ'_drum` and
//! `γ = Σ_s (φ'_s (u_s^⊥·ḋ_s) + u_s·(a_{s+1} − a_s))`, `a = −R(θ) p θ'²`,
//! `φ' = (d^⊥/D² + Δ d/(D² ℓ))·ḋ`, `^⊥` a quarter turn counter-clockwise.
//!
//! `s` is the path joint's own coordinate `q[col]`; `c(s)` the path point in A's frame with
//! derivatives `c', c'', c'''` and direction angle φ (see `path.rs`), `κ = φ'`.
//!
//! Input terms (plan §9.1). A row whose right-hand side is the k-th input `u_k(s)` has
//! `Φ_s = −u_k'` and `Φ_ss = −u_k''`; every other row has `Φ_s = Φ_ss = 0`. No primitive mixes
//! `q` and `s`, so `Φ_qs = 0` for all of them. Hence
//!
//! ```text
//! velocity:      Φ_q q'  = u'   (driver rows; 0 elsewhere)
//! acceleration:  Φ_q q'' = −γ + u''
//! ```
//!
//! where `γ = (Φ_q q')_q q'` collects the terms quadratic in the rates:
//!
//! - Coincident: `γ = −R(θ_A) p_A θ_A'² + R(θ_B) p_B θ_B'²`.
//! - RelAngle, Gear, Rack, CoordEq: linear in `q`, so `γ = 0`.
//! - PathPoint: `γ = −R_A c θ_A'² + 2 B(θ_A) c' θ_A' s' + R_A c'' s'² + R_B p_B θ_B'²`.
//! - PathAngle: `γ = −κ'(s) s'²`.
//! - LineProj: with `D = P_B − P_A`, `D' = r_B' + B(θ_B)p_B θ_B' − r_A' − B(θ_A)p_A θ_A'`,
//!   `γ = −(R(θ_A) w)·D θ_A'² + 2 (B(θ_A) w θ_A')·D' + W·(R(θ_A) p_A θ_A'² − R(θ_B) p_B θ_B'²)`.

use nalgebra::{DMatrix, DVector};

use crate::model::{BodyIdx, CConstraint, CRope, CompiledModel, JointCoord, Rhs};

#[inline]
pub(crate) fn pose_of(model: &CompiledModel, q: &[f64], b: BodyIdx) -> (f64, f64, f64) {
    match b {
        BodyIdx::Ground => (model.ground_pose.x, model.ground_pose.y, model.ground_pose.theta),
        BodyIdx::Moving(i) => (q[3 * i], q[3 * i + 1], q[3 * i + 2]),
    }
}

#[inline]
fn rates_of(qd: &[f64], b: BodyIdx) -> (f64, f64, f64) {
    match b {
        BodyIdx::Ground => (0.0, 0.0, 0.0),
        BodyIdx::Moving(i) => (qd[3 * i], qd[3 * i + 1], qd[3 * i + 2]),
    }
}

/// World position of body-fixed point `p` on a body at pose `(x, y, th)`.
#[inline]
pub fn world_point(x: f64, y: f64, th: f64, p: [f64; 2]) -> [f64; 2] {
    let (s, c) = th.sin_cos();
    [x + c * p[0] - s * p[1], y + s * p[0] + c * p[1]]
}

#[inline]
fn rot(th: f64, p: [f64; 2]) -> [f64; 2] {
    let (s, c) = th.sin_cos();
    [c * p[0] - s * p[1], s * p[0] + c * p[1]]
}

/// `B(θ) p`: derivative of the rotated point with respect to θ.
#[inline]
fn b_times(th: f64, p: [f64; 2]) -> [f64; 2] {
    let (s, c) = th.sin_cos();
    [-s * p[0] - c * p[1], c * p[0] - s * p[1]]
}

#[inline]
fn dot(a: [f64; 2], b: [f64; 2]) -> f64 {
    a[0] * b[0] + a[1] * b[1]
}

#[inline]
fn rhs_value(rhs: Rhs, inputs: &[f64]) -> f64 {
    match rhs {
        Rhs::Const(c) => c,
        Rhs::Input(k) => inputs[k],
    }
}

/// `W · (P_B − P_A)` for a line projection.
fn line_proj(model: &CompiledModel, q: &[f64], a: BodyIdx, b: BodyIdx, pa: [f64; 2], w: [f64; 2], pb: [f64; 2]) -> f64 {
    let (xa, ya, ta) = pose_of(model, q, a);
    let (xb, yb, tb) = pose_of(model, q, b);
    let pwa = world_point(xa, ya, ta, pa);
    let pwb = world_point(xb, yb, tb, pb);
    dot(rot(ta, w), [pwb[0] - pwa[0], pwb[1] - pwa[1]])
}

/// A rope's straight runs at `q`: `(d, D, Δ, ℓ, φ, u)` for each.
struct RopeRun {
    d: [f64; 2],
    dd: f64,
    delta: f64,
    ell: f64,
    phi: f64,
    u: [f64; 2],
}

fn rope_runs(model: &CompiledModel, q: &[f64], rope: &CRope) -> Vec<RopeRun> {
    let c: Vec<[f64; 2]> = rope
        .elems
        .iter()
        .map(|e| {
            let (x, y, t) = pose_of(model, q, e.body);
            world_point(x, y, t, e.p)
        })
        .collect();
    (0..c.len() - 1)
        .map(|s| {
            let (e0, e1) = (&rope.elems[s], &rope.elems[s + 1]);
            let d = [c[s + 1][0] - c[s][0], c[s + 1][1] - c[s][1]];
            let dd = d[0].hypot(d[1]).max(1e-300);
            let delta = e1.sigma * e1.r - e0.sigma * e0.r;
            // Stops closer than their radii allow have no straight run: keep the numbers finite
            // and let the solver report that it cannot assemble.
            let ell = (dd * dd - delta * delta).max(1e-24).sqrt();
            let phi = d[1].atan2(d[0]) - (delta / dd).clamp(-1.0, 1.0).asin();
            RopeRun {
                d,
                dd,
                delta,
                ell,
                phi,
                u: [phi.cos(), phi.sin()],
            }
        })
        .collect()
}

#[inline]
fn wrap_pi(x: f64) -> f64 {
    (x + std::f64::consts::PI).rem_euclid(std::f64::consts::TAU) - std::f64::consts::PI
}

/// The rope's length along its route at `q` (straight runs, wraps and drum terms).
pub(crate) fn rope_length(model: &CompiledModel, q: &[f64], rope: &CRope) -> f64 {
    let runs = rope_runs(model, q, rope);
    let n = rope.elems.len();
    let tg = model.ground_pose.theta;
    let mut len: f64 = runs.iter().map(|r| r.ell).sum();
    for k in 1..n - 1 {
        let e = &rope.elems[k];
        if e.r > 0.0 {
            let w = e.sigma * (runs[k].phi - runs[k - 1].phi);
            len += e.r * (rope.wrap0[k] + wrap_pi(w - rope.wrap0[k]));
        }
    }
    if let Some(dr) = rope.elems[n - 1].drum {
        let e = &rope.elems[n - 1];
        let (_, _, th) = pose_of(model, q, e.body);
        len += e.sigma * e.r * ((th - tg - dr.theta0) - wrap_pi(runs[n - 2].phi - tg - dr.phi0));
    }
    if let Some(dr) = rope.elems[0].drum {
        let e = &rope.elems[0];
        let (_, _, th) = pose_of(model, q, e.body);
        len += e.sigma * e.r * (wrap_pi(runs[0].phi - tg - dr.phi0) - (th - tg - dr.theta0));
    }
    len
}

/// Adds `g · ∂c/∂q` for a stop centred at body-fixed `p` on `body` to row `r0`.
fn add_point_grad(jac: &mut DMatrix<f64>, r0: usize, q: &[f64], body: BodyIdx, p: [f64; 2], g: [f64; 2]) {
    if let BodyIdx::Moving(i) = body {
        let bp = b_times(q[3 * i + 2], p);
        jac[(r0, 3 * i)] += g[0];
        jac[(r0, 3 * i + 1)] += g[1];
        jac[(r0, 3 * i + 2)] += dot(g, bp);
    }
}

/// Velocity of a body-fixed point, and its acceleration at zero `q''` (`−R(θ) p θ'²`).
fn point_rates(q: &[f64], qd: &[f64], body: BodyIdx, p: [f64; 2]) -> ([f64; 2], [f64; 2]) {
    match body {
        BodyIdx::Ground => ([0.0, 0.0], [0.0, 0.0]),
        BodyIdx::Moving(i) => {
            let (th, w) = (q[3 * i + 2], qd[3 * i + 2]);
            let bp = b_times(th, p);
            let rp = rot(th, p);
            (
                [qd[3 * i] + bp[0] * w, qd[3 * i + 1] + bp[1] * w],
                [-rp[0] * w * w, -rp[1] * w * w],
            )
        }
    }
}

/// Evaluate the residual vector Φ(q, u) for all rows.
pub(crate) fn residual(model: &CompiledModel, q: &[f64], inputs: &[f64], phi: &mut DVector<f64>) {
    for e in &model.constraints {
        let r0 = e.first_row;
        match e.c {
            CConstraint::Coincident { a, b, pa, pb } => {
                let (xa, ya, ta) = pose_of(model, q, a);
                let (xb, yb, tb) = pose_of(model, q, b);
                let wa = world_point(xa, ya, ta, pa);
                let wb = world_point(xb, yb, tb, pb);
                phi[r0] = wa[0] - wb[0];
                phi[r0 + 1] = wa[1] - wb[1];
            }
            CConstraint::RelAngle { a, b, rhs } => {
                let (_, _, ta) = pose_of(model, q, a);
                let (_, _, tb) = pose_of(model, q, b);
                phi[r0] = tb - ta - rhs_value(rhs, inputs);
            }
            CConstraint::LineProj { a, b, pa, w, pb, rhs } => {
                phi[r0] = line_proj(model, q, a, b, pa, w, pb) - rhs_value(rhs, inputs);
            }
            CConstraint::PathPoint { a, b, path, col, pb } => {
                let (xa, ya, ta) = pose_of(model, q, a);
                let (xb, yb, tb) = pose_of(model, q, b);
                let c = model.paths[path].eval(q[col]).c;
                let wa = world_point(xa, ya, ta, c);
                let wb = world_point(xb, yb, tb, pb);
                phi[r0] = wa[0] - wb[0];
                phi[r0 + 1] = wa[1] - wb[1];
            }
            CConstraint::PathAngle { a, b, path, col, c } => {
                let (_, _, ta) = pose_of(model, q, a);
                let (_, _, tb) = pose_of(model, q, b);
                phi[r0] = tb - ta - model.paths[path].eval(q[col]).phi - c;
            }
            CConstraint::CoordEq { col, rhs } => {
                phi[r0] = q[col] - rhs_value(rhs, inputs);
            }
            CConstraint::Rack { a, b, r, u, ta0, o0 } => {
                let tg = model.ground_pose.theta;
                let (_, _, ta) = pose_of(model, q, a);
                let (xb, yb, _) = pose_of(model, q, b);
                phi[r0] = r * (ta - tg - ta0) - (u[0] * (xb - o0[0]) + u[1] * (yb - o0[1]));
            }
            CConstraint::Rope { rope } => {
                let rp = &model.ropes[rope];
                phi[r0] = rope_length(model, q, rp) - rp.length;
            }
            CConstraint::Gear {
                a,
                b,
                ra,
                rb,
                sign,
                ta0,
                tb0,
            } => {
                // Gear angles are measured from the ground frame (both axes are fixed to it).
                let tg = model.ground_pose.theta;
                let (_, _, ta) = pose_of(model, q, a);
                let (_, _, tb) = pose_of(model, q, b);
                phi[r0] = ra * (ta - tg - ta0) + sign * rb * (tb - tg - tb0);
            }
        }
    }
}

/// Evaluate the Jacobian Φ_q (rows × coords). `jac` must be pre-sized; it is overwritten.
pub(crate) fn jacobian(model: &CompiledModel, q: &[f64], jac: &mut DMatrix<f64>) {
    jac.fill(0.0);
    for e in &model.constraints {
        let r0 = e.first_row;
        match e.c {
            CConstraint::Coincident { a, b, pa, pb } => {
                if let BodyIdx::Moving(i) = a {
                    let bp = b_times(q[3 * i + 2], pa);
                    jac[(r0, 3 * i)] += 1.0;
                    jac[(r0 + 1, 3 * i + 1)] += 1.0;
                    jac[(r0, 3 * i + 2)] += bp[0];
                    jac[(r0 + 1, 3 * i + 2)] += bp[1];
                }
                if let BodyIdx::Moving(i) = b {
                    let bp = b_times(q[3 * i + 2], pb);
                    jac[(r0, 3 * i)] -= 1.0;
                    jac[(r0 + 1, 3 * i + 1)] -= 1.0;
                    jac[(r0, 3 * i + 2)] -= bp[0];
                    jac[(r0 + 1, 3 * i + 2)] -= bp[1];
                }
            }
            CConstraint::RelAngle { a, b, .. } => {
                if let BodyIdx::Moving(i) = a {
                    jac[(r0, 3 * i + 2)] -= 1.0;
                }
                if let BodyIdx::Moving(i) = b {
                    jac[(r0, 3 * i + 2)] += 1.0;
                }
            }
            CConstraint::LineProj { a, b, pa, w, pb, .. } => {
                let (xa, ya, ta) = pose_of(model, q, a);
                let (xb, yb, tb) = pose_of(model, q, b);
                let pwa = world_point(xa, ya, ta, pa);
                let pwb = world_point(xb, yb, tb, pb);
                let d = [pwb[0] - pwa[0], pwb[1] - pwa[1]];
                let ww = rot(ta, w);
                if let BodyIdx::Moving(i) = a {
                    jac[(r0, 3 * i)] -= ww[0];
                    jac[(r0, 3 * i + 1)] -= ww[1];
                    jac[(r0, 3 * i + 2)] += dot(b_times(ta, w), d) - dot(ww, b_times(ta, pa));
                }
                if let BodyIdx::Moving(i) = b {
                    jac[(r0, 3 * i)] += ww[0];
                    jac[(r0, 3 * i + 1)] += ww[1];
                    jac[(r0, 3 * i + 2)] += dot(ww, b_times(tb, pb));
                }
            }
            CConstraint::PathPoint { a, b, path, col, pb } => {
                let (_, _, ta) = pose_of(model, q, a);
                let e = model.paths[path].eval(q[col]);
                if let BodyIdx::Moving(i) = a {
                    let bc = b_times(ta, e.c);
                    jac[(r0, 3 * i)] += 1.0;
                    jac[(r0 + 1, 3 * i + 1)] += 1.0;
                    jac[(r0, 3 * i + 2)] += bc[0];
                    jac[(r0 + 1, 3 * i + 2)] += bc[1];
                }
                if let BodyIdx::Moving(i) = b {
                    let bp = b_times(q[3 * i + 2], pb);
                    jac[(r0, 3 * i)] -= 1.0;
                    jac[(r0 + 1, 3 * i + 1)] -= 1.0;
                    jac[(r0, 3 * i + 2)] -= bp[0];
                    jac[(r0 + 1, 3 * i + 2)] -= bp[1];
                }
                let rd = rot(ta, e.d1);
                jac[(r0, col)] += rd[0];
                jac[(r0 + 1, col)] += rd[1];
            }
            CConstraint::PathAngle { a, b, path, col, .. } => {
                if let BodyIdx::Moving(i) = a {
                    jac[(r0, 3 * i + 2)] -= 1.0;
                }
                if let BodyIdx::Moving(i) = b {
                    jac[(r0, 3 * i + 2)] += 1.0;
                }
                jac[(r0, col)] -= model.paths[path].eval(q[col]).kappa();
            }
            CConstraint::CoordEq { col, .. } => {
                jac[(r0, col)] += 1.0;
            }
            CConstraint::Rack { a, b, r, u, .. } => {
                if let BodyIdx::Moving(i) = a {
                    jac[(r0, 3 * i + 2)] += r;
                }
                if let BodyIdx::Moving(i) = b {
                    jac[(r0, 3 * i)] -= u[0];
                    jac[(r0, 3 * i + 1)] -= u[1];
                }
            }
            CConstraint::Rope { rope } => {
                let rp = &model.ropes[rope];
                let runs = rope_runs(model, q, rp);
                for (s, run) in runs.iter().enumerate() {
                    let (e0, e1) = (&rp.elems[s], &rp.elems[s + 1]);
                    add_point_grad(jac, r0, q, e1.body, e1.p, run.u);
                    add_point_grad(jac, r0, q, e0.body, e0.p, [-run.u[0], -run.u[1]]);
                }
                let n = rp.elems.len();
                for (k, sign) in [(n - 1, 1.0), (0, -1.0)] {
                    let e = &rp.elems[k];
                    if let (Some(_), BodyIdx::Moving(i)) = (e.drum, e.body) {
                        jac[(r0, 3 * i + 2)] += sign * e.sigma * e.r;
                    }
                }
            }
            CConstraint::Gear { a, b, ra, rb, sign, .. } => {
                if let BodyIdx::Moving(i) = a {
                    jac[(r0, 3 * i + 2)] += ra;
                }
                if let BodyIdx::Moving(i) = b {
                    jac[(r0, 3 * i + 2)] += sign * rb;
                }
            }
        }
    }
}

/// `−Φ_s` for input rates `ud` (one per driver): the right-hand side of the velocity equation.
pub(crate) fn velocity_rhs(model: &CompiledModel, ud: &[f64], out: &mut DVector<f64>) {
    out.fill(0.0);
    for e in &model.constraints {
        let rhs = match e.c {
            CConstraint::RelAngle { rhs, .. }
            | CConstraint::LineProj { rhs, .. }
            | CConstraint::CoordEq { rhs, .. } => rhs,
            _ => continue,
        };
        if let Rhs::Input(k) = rhs {
            out[e.first_row] = ud[k];
        }
    }
}

/// `γ = (Φ_q q')_q q'`, the part of `Φ''` quadratic in the rates.
pub(crate) fn gamma(model: &CompiledModel, q: &[f64], qd: &[f64], out: &mut DVector<f64>) {
    out.fill(0.0);
    for e in &model.constraints {
        let r0 = e.first_row;
        match e.c {
            CConstraint::Coincident { a, b, pa, pb } => {
                let (_, _, ta) = pose_of(model, q, a);
                let (_, _, tb) = pose_of(model, q, b);
                let (_, _, wa) = rates_of(qd, a);
                let (_, _, wb) = rates_of(qd, b);
                let ra = rot(ta, pa);
                let rb = rot(tb, pb);
                out[r0] = -ra[0] * wa * wa + rb[0] * wb * wb;
                out[r0 + 1] = -ra[1] * wa * wa + rb[1] * wb * wb;
            }
            CConstraint::RelAngle { .. }
            | CConstraint::Gear { .. }
            | CConstraint::Rack { .. }
            | CConstraint::CoordEq { .. } => {}
            CConstraint::Rope { rope } => {
                let rp = &model.ropes[rope];
                let runs = rope_runs(model, q, rp);
                let mut g = 0.0;
                for (s, run) in runs.iter().enumerate() {
                    let (e0, e1) = (&rp.elems[s], &rp.elems[s + 1]);
                    let (v0, a0) = point_rates(q, qd, e0.body, e0.p);
                    let (v1, a1) = point_rates(q, qd, e1.body, e1.p);
                    let dd = [v1[0] - v0[0], v1[1] - v0[1]];
                    let d2 = run.dd * run.dd;
                    let perp_d = [-run.d[1], run.d[0]];
                    let dphi = [
                        perp_d[0] / d2 + run.delta * run.d[0] / (d2 * run.ell),
                        perp_d[1] / d2 + run.delta * run.d[1] / (d2 * run.ell),
                    ];
                    let phid = dot(dphi, dd);
                    let perp_u = [-run.u[1], run.u[0]];
                    g += phid * dot(perp_u, dd) + dot(run.u, [a1[0] - a0[0], a1[1] - a0[1]]);
                }
                out[r0] = g;
            }
            CConstraint::PathPoint { a, b, path, col, pb } => {
                let (_, _, ta) = pose_of(model, q, a);
                let (_, _, tb) = pose_of(model, q, b);
                let (_, _, wa) = rates_of(qd, a);
                let (_, _, wb) = rates_of(qd, b);
                let sd = qd[col];
                let e = model.paths[path].eval(q[col]);
                let rc = rot(ta, e.c);
                let bd = b_times(ta, e.d1);
                let rdd = rot(ta, e.d2);
                let rb = rot(tb, pb);
                for k in 0..2 {
                    out[r0 + k] = -rc[k] * wa * wa + 2.0 * bd[k] * wa * sd + rdd[k] * sd * sd + rb[k] * wb * wb;
                }
            }
            CConstraint::PathAngle { path, col, .. } => {
                let sd = qd[col];
                out[r0] = -model.paths[path].eval(q[col]).dkappa() * sd * sd;
            }
            CConstraint::LineProj { a, b, pa, w, pb, .. } => {
                let (xa, ya, ta) = pose_of(model, q, a);
                let (xb, yb, tb) = pose_of(model, q, b);
                let (vxa, vya, wa) = rates_of(qd, a);
                let (vxb, vyb, wb) = rates_of(qd, b);
                let pwa = world_point(xa, ya, ta, pa);
                let pwb = world_point(xb, yb, tb, pb);
                let d = [pwb[0] - pwa[0], pwb[1] - pwa[1]];
                let bpa = b_times(ta, pa);
                let bpb = b_times(tb, pb);
                let dd = [
                    vxb + bpb[0] * wb - vxa - bpa[0] * wa,
                    vyb + bpb[1] * wb - vya - bpa[1] * wa,
                ];
                let ww = rot(ta, w);
                let bw = b_times(ta, w);
                let rpa = rot(ta, pa);
                let rpb = rot(tb, pb);
                let quad = [rpa[0] * wa * wa - rpb[0] * wb * wb, rpa[1] * wa * wa - rpb[1] * wb * wb];
                out[r0] = -dot(ww, d) * wa * wa + 2.0 * wa * dot(bw, dd) + dot(ww, quad);
            }
        }
    }
}

/// Current value of a joint coordinate (angle in radians or displacement in metres).
pub(crate) fn coord_value(model: &CompiledModel, q: &[f64], c: JointCoord) -> f64 {
    match c {
        JointCoord::Angle { a, b } => {
            let (_, _, ta) = pose_of(model, q, a);
            let (_, _, tb) = pose_of(model, q, b);
            tb - ta
        }
        JointCoord::Displacement { a, b, pa, e, pb } => line_proj(model, q, a, b, pa, e, pb),
        JointCoord::Path { col } => q[col],
    }
}

/// Public wrappers for tests and diagnostics.
pub fn eval_residual(model: &CompiledModel, q: &[f64], inputs: &[f64]) -> Vec<f64> {
    let mut phi = DVector::zeros(model.n_rows());
    residual(model, q, inputs, &mut phi);
    phi.as_slice().to_vec()
}

/// Jacobian in row-major order (`rows × coords`).
pub fn eval_jacobian(model: &CompiledModel, q: &[f64]) -> Vec<f64> {
    let mut j = DMatrix::zeros(model.n_rows(), model.n_coords());
    jacobian(model, q, &mut j);
    let mut out = Vec::with_capacity(j.len());
    for r in 0..j.nrows() {
        for c in 0..j.ncols() {
            out.push(j[(r, c)]);
        }
    }
    out
}

/// `γ = (Φ_q q')_q q'` for tests.
pub fn eval_gamma(model: &CompiledModel, q: &[f64], qd: &[f64]) -> Vec<f64> {
    let mut g = DVector::zeros(model.n_rows());
    gamma(model, q, qd, &mut g);
    g.as_slice().to_vec()
}

/// Joint coordinates in joint order (`NaN` for joints without one, i.e. fixed and gear).
pub fn eval_joint_coords(model: &CompiledModel, q: &[f64]) -> Vec<f64> {
    model
        .joints
        .iter()
        .map(|j| j.coord.map_or(f64::NAN, |c| coord_value(model, q, c)))
        .collect()
}
