//! Rope geometry: straight runs, and how far the rope is turned round each stop.
//!
//! An angle read from a pose is only known up to whole turns, so the wrap on a pulley and the
//! winding on a drum are tracked: every solve carries the turns of the pose it started from
//! ([`RopeTurns`]) and takes the value nearest to them, moving them along with the pose. A pose
//! given without its history (a stored one, a guess) gets the whole turns that make the rope's
//! fixed length fit ([`RopeTurns::at`]).
//!
//! The rope equation alone also has solutions no rope can take. [`problem`] names them, and a
//! solve that ends in one does not count as converged (constraints are never quietly wrong):
//!
//! - two stops overlap, so no straight run fits between them;
//! - the rope is turned less than nothing round a pulley: it has left it, and would have to push.

use std::f64::consts::{PI, TAU};

use crate::constraints::{pose_of, world_point};
use crate::model::{CRope, CompiledModel};

/// A rope this far (radians) short of touching a pulley still touches it: rounding of a rope
/// that runs straight past.
pub(crate) const TOUCH_TOL: f64 = 1e-6;
/// Two centres must be further apart than their tangent offset by this (metres).
pub(crate) const RUN_TOL: f64 = 1e-12;
/// A stored pose holds the rope's length, up to whole turns, within this fraction of it.
const LAP_FIT: f64 = 1e-6;

/// A straight run at `q`: `d`, `D`, `Δ`, `ℓ`, `φ`, `u` of the notes in constraints.rs.
pub(crate) struct RopeRun {
    pub d: [f64; 2],
    pub dd: f64,
    pub delta: f64,
    pub ell: f64,
    pub phi: f64,
    pub u: [f64; 2],
}

pub(crate) fn rope_runs(model: &CompiledModel, q: &[f64], rope: &CRope) -> Vec<RopeRun> {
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
            // while iterating. `problem` reports a solve that ends there.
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

/// `x` plus the whole turns that bring it nearest to `to`.
#[inline]
fn nearest(x: f64, to: f64) -> f64 {
    to + (x - to + PI).rem_euclid(TAU) - PI
}

/// One rope's turns, whole turns included.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Turns {
    /// Wrap on each stop (radians; 0 at the ends and at anchors).
    pub wrap: Vec<f64>,
    /// Direction of the first and last run from the drum's reference `φ0` (0 without a drum).
    pub start: f64,
    pub end: f64,
}

impl Turns {
    /// The turns at `runs` nearest to `near`.
    fn nearest_to(near: &Turns, model: &CompiledModel, rope: &CRope, runs: &[RopeRun]) -> Turns {
        let n = rope.elems.len();
        let tg = model.ground_pose.theta;
        let mut wrap = vec![0.0; n];
        for k in 1..n - 1 {
            let e = &rope.elems[k];
            if e.r > 0.0 {
                wrap[k] = nearest(e.sigma * (runs[k].phi - runs[k - 1].phi), near.wrap[k]);
            }
        }
        let drum =
            |k: usize, run: &RopeRun, to: f64| rope.elems[k].drum.map_or(0.0, |dr| nearest(run.phi - tg - dr.phi0, to));
        Turns {
            wrap,
            start: drum(0, &runs[0], near.start),
            end: drum(n - 1, &runs[n - 2], near.end),
        }
    }

    /// The rope's length along its route (straight runs, wraps and drum terms).
    fn length(&self, model: &CompiledModel, q: &[f64], rope: &CRope, runs: &[RopeRun]) -> f64 {
        let n = rope.elems.len();
        let tg = model.ground_pose.theta;
        let mut len: f64 = runs.iter().map(|r| r.ell).sum();
        for (e, w) in rope.elems.iter().zip(&self.wrap) {
            len += e.r * w;
        }
        for (k, sign, phi) in [(n - 1, 1.0, self.end), (0, -1.0, self.start)] {
            let e = &rope.elems[k];
            if let Some(dr) = e.drum {
                let (_, _, th) = pose_of(model, q, e.body);
                len += sign * e.sigma * e.r * ((th - tg - dr.theta0) - phi);
            }
        }
        len
    }

    /// Add whole turns on one stop if that makes the rope's length fit the pose. Drums first:
    /// they are what rope winds on, turn after turn.
    fn fit_laps(&mut self, rope: &CRope, residual: f64) {
        let tol = LAP_FIT * rope.length;
        if residual.abs() <= tol {
            return;
        }
        let n = rope.elems.len();
        let laps = |per: f64| {
            let k = (-residual / per).round();
            (k != 0.0 && (residual + k * per).abs() <= tol).then_some(k * TAU)
        };
        for (k, sign, phi) in [(n - 1, -1.0, &mut self.end), (0, 1.0, &mut self.start)] {
            let e = &rope.elems[k];
            if e.drum.is_some()
                && let Some(a) = laps(sign * e.sigma * e.r * TAU)
            {
                *phi += a;
                return;
            }
        }
        for (e, w) in rope.elems.iter().zip(&mut self.wrap).take(n - 1).skip(1) {
            if e.r > 0.0
                && let Some(a) = laps(e.r * TAU)
                && *w + a >= -TOUCH_TOL
            {
                *w += a;
                return;
            }
        }
    }
}

/// The turns of every rope in a model, in `model.ropes` order.
#[derive(Debug, Clone, Default)]
pub(crate) struct RopeTurns(pub Vec<Turns>);

impl RopeTurns {
    /// The turns at pose `q`, for a pose without a history: nearest to the authored ones, with
    /// the whole turns that make each rope's length fit.
    pub fn at(model: &CompiledModel, q: &[f64]) -> RopeTurns {
        let mut out = model.rope_turns.clone();
        for (rope, t) in model.ropes.iter().zip(&mut out.0) {
            let runs = rope_runs(model, q, rope);
            *t = Turns::nearest_to(t, model, rope, &runs);
            let residual = t.length(model, q, rope, &runs) - rope.length;
            t.fit_laps(rope, residual);
        }
        out
    }

    /// Follow the pose to `q`: the turns nearest to the present ones.
    pub fn advance(&mut self, model: &CompiledModel, q: &[f64]) {
        for (rope, t) in model.ropes.iter().zip(&mut self.0) {
            let runs = rope_runs(model, q, rope);
            *t = Turns::nearest_to(t, model, rope, &runs);
        }
    }

    /// Length of rope `i` at `q` minus its fixed length, tracked from these turns.
    pub fn residual(&self, model: &CompiledModel, q: &[f64], i: usize) -> f64 {
        let rope = &model.ropes[i];
        let runs = rope_runs(model, q, rope);
        let t = Turns::nearest_to(&self.0[i], model, rope, &runs);
        t.length(model, q, rope, &runs) - rope.length
    }
}

/// Why no rope can lie as the solved pose `q` says, if so: the rope's owner index and a message.
pub(crate) fn problem(model: &CompiledModel, q: &[f64], turns: &RopeTurns) -> Option<(usize, String)> {
    for (rope, t) in model.ropes.iter().zip(&turns.0) {
        let id = &model.owner_ids[rope.owner];
        let runs = rope_runs(model, q, rope);
        for (s, run) in runs.iter().enumerate() {
            if run.dd <= run.delta.abs() + RUN_TOL {
                return Some((
                    rope.owner,
                    format!(
                        "rope '{id}': stops {} and {} overlap, so the rope cannot run straight between them",
                        s + 1,
                        s + 2
                    ),
                ));
            }
        }
        let now = Turns::nearest_to(t, model, rope, &runs);
        for (k, w) in now.wrap.iter().enumerate() {
            if *w < -TOUCH_TOL {
                return Some((
                    rope.owner,
                    format!(
                        "rope '{id}': it no longer touches the pulley at stop {}, and a rope cannot push",
                        k + 1
                    ),
                ));
            }
        }
    }
    None
}
