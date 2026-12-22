//! Paths for the path joint (ADR-013): a chain of lines, arcs and cubic Hermite pieces,
//! parametrised by distance `s` along the path.
//!
//! Lines and arcs are parametrised exactly by arc length. A cubic `H(u)`, `u ∈ [0, 1]`, uses
//! `u = s_local / ℓ` with `ℓ` its length (8-point Gauss–Legendre), so its parameter is close to,
//! but not exactly, arc length.
//!
//! [`Path::eval`] returns the point `c(s)` and its first three derivatives with respect to `s`,
//! plus the *unwrapped* direction angle `φ(s)` (continuous along the path; corners add their
//! turn). Outside `[0, L]` an open path continues straight along its end tangent, so the
//! equations stay smooth while the range limit reports the overrun. A closed path wraps with
//! period `L`, and φ gains the path's total turning on each lap.

use serde::{Deserialize, Serialize};
use std::f64::consts::PI;

/// One piece of a path, in the owning body's local frame.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum PathSeg {
    Line {
        a: [f64; 2],
        b: [f64; 2],
    },
    /// Counter-clockwise for positive `sweep` (radians, non-zero).
    Arc {
        center: [f64; 2],
        radius: f64,
        start: f64,
        sweep: f64,
    },
    /// Hermite cubic from `p0` to `p1`; `t0`, `t1` are derivatives with respect to `u ∈ [0, 1]`.
    Cubic {
        p0: [f64; 2],
        p1: [f64; 2],
        t0: [f64; 2],
        t1: [f64; 2],
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PathDef {
    pub segments: Vec<PathSeg>,
    /// The last segment ends where the first begins; the coordinate wraps.
    #[serde(default)]
    pub closed: bool,
}

/// A path evaluated at one `s`: point, derivatives with respect to `s`, direction angle.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct PathEval {
    pub c: [f64; 2],
    pub d1: [f64; 2],
    pub d2: [f64; 2],
    pub d3: [f64; 2],
    /// Unwrapped direction angle φ(s).
    pub phi: f64,
}

impl PathEval {
    /// `κ = dφ/ds = (c'×c'')/|c'|²`.
    pub fn kappa(&self) -> f64 {
        cross(self.d1, self.d2) / dot(self.d1, self.d1)
    }

    /// `dκ/ds = (c'×c''')/|c'|² − 2(c'×c'')(c'·c'')/|c'|⁴`.
    pub fn dkappa(&self) -> f64 {
        let v2 = dot(self.d1, self.d1);
        cross(self.d1, self.d3) / v2 - 2.0 * cross(self.d1, self.d2) * dot(self.d1, self.d2) / (v2 * v2)
    }
}

/// Ends of consecutive segments must meet within this distance (metres). ADR-013.
pub const JOIN_TOL: f64 = 1e-6;
/// With `tangent` orientation the path may not turn by more than this at a joint between
/// segments (1°): the part would snap round the corner. ADR-013.
pub const TANGENT_CORNER_LIMIT: f64 = PI / 180.0;
/// A direction jump smaller than this (radians) is not a corner.
pub const CORNER_EPS: f64 = 1e-9;
/// Largest turn a single cubic may make (it is checked, never assumed).
const MAX_CUBIC_TURN: f64 = PI / 2.0;

#[inline]
fn dot(a: [f64; 2], b: [f64; 2]) -> f64 {
    a[0] * b[0] + a[1] * b[1]
}

#[inline]
fn cross(a: [f64; 2], b: [f64; 2]) -> f64 {
    a[0] * b[1] - a[1] * b[0]
}

/// Wrap an angle to (−π, π].
fn wrap(a: f64) -> f64 {
    let r = a.rem_euclid(2.0 * PI);
    if r > PI { r - 2.0 * PI } else { r }
}

fn finite(p: [f64; 2]) -> bool {
    p[0].is_finite() && p[1].is_finite()
}

/// Hermite basis and derivatives at `u`: rows are order 0..=3, columns p0, t0, p1, t1.
fn hermite(u: f64) -> [[f64; 4]; 4] {
    let (u2, u3) = (u * u, u * u * u);
    [
        [
            2.0 * u3 - 3.0 * u2 + 1.0,
            u3 - 2.0 * u2 + u,
            -2.0 * u3 + 3.0 * u2,
            u3 - u2,
        ],
        [
            6.0 * u2 - 6.0 * u,
            3.0 * u2 - 4.0 * u + 1.0,
            -6.0 * u2 + 6.0 * u,
            3.0 * u2 - 2.0 * u,
        ],
        [12.0 * u - 6.0, 6.0 * u - 4.0, -12.0 * u + 6.0, 6.0 * u - 2.0],
        [12.0, 6.0, -12.0, 6.0],
    ]
}

fn cubic_at(p0: [f64; 2], t0: [f64; 2], p1: [f64; 2], t1: [f64; 2], u: f64, order: usize) -> [f64; 2] {
    let h = hermite(u)[order];
    [
        h[0] * p0[0] + h[1] * t0[0] + h[2] * p1[0] + h[3] * t1[0],
        h[0] * p0[1] + h[1] * t0[1] + h[2] * p1[1] + h[3] * t1[1],
    ]
}

/// 8-point Gauss–Legendre on [0, 1].
const GL8: [(f64, f64); 8] = [
    (0.019855071751231856, 0.05061426814518813),
    (0.10166676129318664, 0.11119051722668724),
    (0.2372337950418355, 0.15685332293894363),
    (0.4082826787521751, 0.181341891689181),
    (0.591717321247825, 0.181341891689181),
    (0.7627662049581645, 0.15685332293894363),
    (0.8983332387068134, 0.11119051722668724),
    (0.9801449282487681, 0.05061426814518813),
];

/// A compiled path: segments with their start distances, lengths and start angles.
#[derive(Debug, Clone)]
pub struct Path {
    segs: Vec<PathSeg>,
    start: Vec<f64>,
    len: Vec<f64>,
    /// Unwrapped direction angle at the start of each segment.
    phi0: Vec<f64>,
    total: f64,
    closed: bool,
    /// Turning per lap of a closed path (a multiple of 2π up to rounding).
    turn: f64,
    /// Largest corner (direction jump) between consecutive segments, radians.
    max_corner: f64,
    /// Distances along the path where it has a corner.
    corners: Vec<f64>,
}

/// Local evaluation of one segment at distance `t` from its start (`len` its length).
fn seg_eval(seg: &PathSeg, len: f64, t: f64) -> ([f64; 2], [f64; 2], [f64; 2], [f64; 2]) {
    match *seg {
        PathSeg::Line { a, b } => {
            let e = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
            ([a[0] + e[0] * t, a[1] + e[1] * t], e, [0.0; 2], [0.0; 2])
        }
        PathSeg::Arc {
            center,
            radius: r,
            start,
            sweep,
        } => {
            let sg = sweep.signum();
            let ang = start + sg * t / r;
            let (sn, cs) = ang.sin_cos();
            (
                [center[0] + r * cs, center[1] + r * sn],
                [-sg * sn, sg * cs],
                [-cs / r, -sn / r],
                [sg * sn / (r * r), -sg * cs / (r * r)],
            )
        }
        PathSeg::Cubic { p0, p1, t0, t1 } => {
            let u = t / len;
            let d = |o: usize| cubic_at(p0, t0, p1, t1, u, o);
            let (c, h1, h2, h3) = (d(0), d(1), d(2), d(3));
            (
                c,
                [h1[0] / len, h1[1] / len],
                [h2[0] / (len * len), h2[1] / (len * len)],
                [h3[0] / (len * len * len), h3[1] / (len * len * len)],
            )
        }
    }
}

fn seg_len(seg: &PathSeg) -> f64 {
    match *seg {
        PathSeg::Line { a, b } => (b[0] - a[0]).hypot(b[1] - a[1]),
        PathSeg::Arc { radius, sweep, .. } => radius * sweep.abs(),
        PathSeg::Cubic { p0, p1, t0, t1 } => GL8
            .iter()
            .map(|&(u, w)| {
                let d = cubic_at(p0, t0, p1, t1, u, 1);
                w * d[0].hypot(d[1])
            })
            .sum(),
    }
}

fn seg_ok(seg: &PathSeg) -> bool {
    match *seg {
        PathSeg::Line { a, b } => finite(a) && finite(b),
        PathSeg::Arc {
            center,
            radius,
            start,
            sweep,
        } => {
            finite(center)
                && radius.is_finite()
                && radius > 0.0
                && start.is_finite()
                && sweep.is_finite()
                && sweep != 0.0
                && sweep.abs() <= 2.0 * PI + 1e-12
        }
        PathSeg::Cubic { p0, p1, t0, t1 } => finite(p0) && finite(p1) && finite(t0) && finite(t1),
    }
}

impl Path {
    pub fn compile(def: &PathDef) -> Result<Path, String> {
        if def.segments.is_empty() {
            return Err("the path has no segments".into());
        }
        let n = def.segments.len();
        let mut start = Vec::with_capacity(n);
        let mut len = Vec::with_capacity(n);
        let mut phi0 = Vec::with_capacity(n);
        let mut total = 0.0;
        let mut max_corner: f64 = 0.0;
        let mut corners = Vec::new();
        let mut prev_end: Option<([f64; 2], [f64; 2], f64)> = None; // point, tangent, unwrapped φ
        for (i, seg) in def.segments.iter().enumerate() {
            if !seg_ok(seg) {
                return Err(format!("path segment {i} has an invalid value"));
            }
            let l = seg_len(seg);
            if !(l > 0.0 && l.is_finite()) {
                return Err(format!("path segment {i} has zero length"));
            }
            let (c0, d0, _, _) = seg_eval(seg, l, 0.0);
            let a0 = d0[1].atan2(d0[0]);
            let phi = match prev_end {
                None => a0,
                Some((p, d, phi_end)) => {
                    let gap = (c0[0] - p[0]).hypot(c0[1] - p[1]);
                    if gap > JOIN_TOL {
                        return Err(format!(
                            "path segment {i} does not start where segment {} ends ({:.3} mm apart)",
                            i - 1,
                            gap * 1e3
                        ));
                    }
                    let corner = wrap(a0 - d[1].atan2(d[0]));
                    max_corner = max_corner.max(corner.abs());
                    if corner.abs() > CORNER_EPS {
                        corners.push(total);
                    }
                    phi_end + corner
                }
            };
            let turn = seg_turn(seg, l)?;
            let (c1, d1, _, _) = seg_eval(seg, l, l);
            start.push(total);
            len.push(l);
            phi0.push(phi);
            total += l;
            prev_end = Some((c1, d1, phi + turn));
        }
        let mut turn = 0.0;
        if def.closed {
            let (p, d, phi_end) = prev_end.unwrap();
            let (c0, d0, _, _) = seg_eval(&def.segments[0], len[0], 0.0);
            let gap = (c0[0] - p[0]).hypot(c0[1] - p[1]);
            if gap > JOIN_TOL {
                return Err(format!(
                    "the path is marked closed but its ends are {:.3} mm apart",
                    gap * 1e3
                ));
            }
            let corner = wrap(d0[1].atan2(d0[0]) - d[1].atan2(d[0]));
            max_corner = max_corner.max(corner.abs());
            if corner.abs() > CORNER_EPS {
                corners.push(0.0);
            }
            turn = phi_end + corner - phi0[0];
        }
        Ok(Path {
            segs: def.segments.clone(),
            start,
            len,
            phi0,
            total,
            closed: def.closed,
            turn,
            max_corner,
            corners,
        })
    }

    pub fn length(&self) -> f64 {
        self.total
    }

    pub fn is_closed(&self) -> bool {
        self.closed
    }

    /// Largest direction jump between consecutive segments (radians).
    pub fn max_corner(&self) -> f64 {
        self.max_corner
    }

    /// Whether moving from `a` to `b` along the path passes (or lands on) a corner.
    pub fn crosses_corner(&self, a: f64, b: f64) -> bool {
        let (lo, hi) = if a <= b { (a, b) } else { (b, a) };
        self.corners.iter().any(|&c| {
            if self.closed {
                // Some lap's copy of the corner lies in [lo, hi].
                let k = ((lo - c) / self.total).ceil();
                c + k * self.total <= hi
            } else {
                lo <= c && c <= hi
            }
        })
    }

    /// Largest distance of any path point from the frame origin (for scaling).
    pub fn extent(&self) -> f64 {
        let mut e: f64 = 0.0;
        for (i, seg) in self.segs.iter().enumerate() {
            for k in 0..=8 {
                let (c, ..) = seg_eval(seg, self.len[i], self.len[i] * k as f64 / 8.0);
                e = e.max(c[0].hypot(c[1]));
            }
        }
        e
    }

    fn locate(&self, s: f64) -> usize {
        match self
            .start
            .binary_search_by(|v| v.partial_cmp(&s).unwrap_or(std::cmp::Ordering::Less))
        {
            Ok(i) => i,
            Err(0) => 0,
            Err(i) => i - 1,
        }
    }

    fn eval_inside(&self, s: f64) -> PathEval {
        let i = self.locate(s);
        let t = (s - self.start[i]).clamp(0.0, self.len[i]);
        let seg = &self.segs[i];
        let (c, d1, d2, d3) = seg_eval(seg, self.len[i], t);
        let phi = match seg {
            PathSeg::Line { .. } => self.phi0[i],
            PathSeg::Arc { radius, sweep, .. } => self.phi0[i] + sweep.signum() * t / radius,
            PathSeg::Cubic { .. } => {
                let (_, s0, _, _) = seg_eval(seg, self.len[i], 0.0);
                self.phi0[i] + wrap(d1[1].atan2(d1[0]) - s0[1].atan2(s0[0]))
            }
        };
        PathEval { c, d1, d2, d3, phi }
    }

    /// Evaluate at distance `s` (any real value; see the module notes for `s` outside `[0, L]`).
    pub fn eval(&self, s: f64) -> PathEval {
        if self.closed {
            let k = (s / self.total).floor();
            let mut e = self.eval_inside(s - k * self.total);
            e.phi += k * self.turn;
            return e;
        }
        let (edge, over) = if s < 0.0 {
            (0.0, s)
        } else if s > self.total {
            (self.total, s - self.total)
        } else {
            return self.eval_inside(s);
        };
        let e = self.eval_inside(edge);
        PathEval {
            c: [e.c[0] + e.d1[0] * over, e.c[1] + e.d1[1] * over],
            d1: e.d1,
            d2: [0.0; 2],
            d3: [0.0; 2],
            phi: e.phi,
        }
    }

    /// Distance along the path of the point closest to `p` (within `[0, L]`).
    pub fn closest(&self, p: [f64; 2]) -> f64 {
        let mut best = (f64::INFINITY, 0.0);
        let mut consider = |s: f64| {
            let c = self.eval_inside(s).c;
            let d = (c[0] - p[0]).hypot(c[1] - p[1]);
            if d < best.0 {
                best = (d, s);
            }
        };
        for (i, seg) in self.segs.iter().enumerate() {
            let (s0, l) = (self.start[i], self.len[i]);
            match *seg {
                PathSeg::Line { a, b } => {
                    let e = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
                    consider(s0 + dot(e, [p[0] - a[0], p[1] - a[1]]).clamp(0.0, l));
                }
                PathSeg::Arc {
                    center,
                    radius,
                    start,
                    sweep,
                } => {
                    let ang = (p[1] - center[1]).atan2(p[0] - center[0]);
                    // Distance from the arc start to `ang`, travelling in the sweep direction.
                    let along = (sweep.signum() * (ang - start)).rem_euclid(2.0 * PI);
                    if along <= sweep.abs() {
                        consider(s0 + along * radius);
                    }
                    consider(s0);
                    consider(s0 + l);
                }
                PathSeg::Cubic { .. } => {
                    // Best of 32 samples, then Newton on f(t) = (c(t) − p)·c'(t).
                    let dist = |t: f64| {
                        let c = seg_eval(seg, l, t).0;
                        (c[0] - p[0]).hypot(c[1] - p[1])
                    };
                    let best_sample = (0..=32)
                        .map(|k| l * k as f64 / 32.0)
                        .min_by(|x, y| dist(*x).total_cmp(&dist(*y)))
                        .unwrap_or(0.0);
                    let mut t = best_sample;
                    for _ in 0..8 {
                        let (c, d1, d2, _) = seg_eval(seg, l, t);
                        let r = [c[0] - p[0], c[1] - p[1]];
                        let f = dot(r, d1);
                        let df = dot(d1, d1) + dot(r, d2);
                        if df.abs() < 1e-300 {
                            break;
                        }
                        t = (t - f / df).clamp(0.0, l);
                    }
                    // Beyond the centre of curvature Newton can run to a farther stationary
                    // point (or a local maximum): keep the sample then.
                    if dist(t) > dist(best_sample) * (1.0 + 1e-12) {
                        t = best_sample;
                    }
                    consider(s0 + t);
                }
            }
        }
        best.1
    }
}

/// Turning of a segment from start to end (radians, signed). Cubics are checked to turn
/// monotonically little enough that the direction can be unwrapped from the start angle.
fn seg_turn(seg: &PathSeg, l: f64) -> Result<f64, String> {
    match *seg {
        PathSeg::Line { .. } => Ok(0.0),
        PathSeg::Arc { sweep, .. } => Ok(sweep),
        PathSeg::Cubic { .. } => {
            let dir = |t: f64| {
                let d = seg_eval(seg, l, t).1;
                if d[0] == 0.0 && d[1] == 0.0 {
                    None
                } else {
                    Some(d[1].atan2(d[0]))
                }
            };
            let a0 = dir(0.0).ok_or("a path cubic has a zero tangent")?;
            let mut acc = 0.0;
            let mut prev = a0;
            for k in 1..=32 {
                let a = dir(l * k as f64 / 32.0).ok_or("a path cubic has a zero tangent")?;
                acc += wrap(a - prev);
                prev = a;
                if acc.abs() > MAX_CUBIC_TURN {
                    return Err("a path cubic turns more than 90°; resample the path more finely".into());
                }
            }
            Ok(acc)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fd_check(path: &Path, s: f64) {
        let h = 1e-6;
        let e = path.eval(s);
        let (a, b) = (path.eval(s - h), path.eval(s + h));
        for k in 0..2 {
            assert!((e.d1[k] - (b.c[k] - a.c[k]) / (2.0 * h)).abs() < 1e-6, "d1 at {s}");
            assert!((e.d2[k] - (b.d1[k] - a.d1[k]) / (2.0 * h)).abs() < 1e-5, "d2 at {s}");
            assert!(
                (e.d3[k] - (b.d2[k] - a.d2[k]) / (2.0 * h)).abs() < 1e-3 * (1.0 + e.d3[k].abs()),
                "d3 at {s}"
            );
        }
        assert!((e.kappa() - (b.phi - a.phi) / (2.0 * h)).abs() < 1e-5, "kappa at {s}");
        assert!(
            (e.dkappa() - (b.kappa() - a.kappa()) / (2.0 * h)).abs() < 1e-3 * (1.0 + e.dkappa().abs()),
            "dkappa at {s}"
        );
    }

    fn line_arc() -> Path {
        Path::compile(&PathDef {
            segments: vec![
                PathSeg::Line {
                    a: [0.0, 0.0],
                    b: [0.05, 0.0],
                },
                PathSeg::Arc {
                    center: [0.05, 0.02],
                    radius: 0.02,
                    start: -PI / 2.0,
                    sweep: PI / 2.0,
                },
            ],
            closed: false,
        })
        .unwrap()
    }

    #[test]
    fn line_then_arc_is_exact_arc_length() {
        let p = line_arc();
        assert!((p.length() - (0.05 + 0.01 * PI)).abs() < 1e-15);
        let e = p.eval(0.05 + 0.01 * PI);
        assert!((e.c[0] - 0.07).abs() < 1e-15 && (e.c[1] - 0.02).abs() < 1e-15);
        assert!((e.phi - PI / 2.0).abs() < 1e-15);
        assert!((p.eval(0.05 + 0.005 * PI).kappa() - 50.0).abs() < 1e-9);
        assert!(p.max_corner() < 1e-12);
    }

    #[test]
    fn open_path_continues_straight_past_its_ends() {
        let p = line_arc();
        let e = p.eval(-0.01);
        assert_eq!(e.c, [-0.01, 0.0]);
        let l = p.length();
        let e = p.eval(l + 0.01);
        assert!((e.c[0] - 0.07).abs() < 1e-15 && (e.c[1] - 0.03).abs() < 1e-15);
        assert_eq!(e.d2, [0.0, 0.0]);
    }

    #[test]
    fn closed_circle_wraps_and_phi_keeps_turning() {
        let p = Path::compile(&PathDef {
            segments: vec![PathSeg::Arc {
                center: [0.0, 0.0],
                radius: 0.01,
                start: 0.0,
                sweep: 2.0 * PI,
            }],
            closed: true,
        })
        .unwrap();
        let l = p.length();
        let (a, b) = (p.eval(0.25 * l), p.eval(1.25 * l));
        assert!((a.c[0] - b.c[0]).abs() < 1e-15 && (a.c[1] - b.c[1]).abs() < 1e-15);
        assert!((b.phi - a.phi - 2.0 * PI).abs() < 1e-12);
        // Half a turn back from a quarter lap: φ drops by π (continuity across the seam).
        assert!((p.eval(-0.25 * l).phi - (a.phi - PI)).abs() < 1e-12);
    }

    #[test]
    fn derivatives_match_finite_differences() {
        let p = line_arc();
        for s in [0.01, 0.03, 0.06, 0.07] {
            fd_check(&p, s);
        }
        let cubic = Path::compile(&PathDef {
            segments: vec![
                PathSeg::Cubic {
                    p0: [0.0, 0.0],
                    p1: [0.03, 0.01],
                    t0: [0.03, 0.0],
                    t1: [0.025, 0.02],
                },
                PathSeg::Cubic {
                    p0: [0.03, 0.01],
                    p1: [0.05, 0.04],
                    t0: [0.025, 0.02],
                    t1: [0.0, 0.035],
                },
            ],
            closed: false,
        })
        .unwrap();
        assert!(cubic.max_corner() < 1e-12);
        for k in 1..20 {
            fd_check(&cubic, cubic.length() * k as f64 / 20.0 + 1e-4);
        }
    }

    #[test]
    fn corners_are_measured_and_gaps_rejected() {
        let p = Path::compile(&PathDef {
            segments: vec![
                PathSeg::Line {
                    a: [0.0, 0.0],
                    b: [0.01, 0.0],
                },
                PathSeg::Line {
                    a: [0.01, 0.0],
                    b: [0.01, 0.01],
                },
            ],
            closed: false,
        })
        .unwrap();
        assert!((p.max_corner() - PI / 2.0).abs() < 1e-12);
        assert!((p.eval(0.015).phi - PI / 2.0).abs() < 1e-12);
        let gap = Path::compile(&PathDef {
            segments: vec![
                PathSeg::Line {
                    a: [0.0, 0.0],
                    b: [0.01, 0.0],
                },
                PathSeg::Line {
                    a: [0.0101, 0.0],
                    b: [0.02, 0.0],
                },
            ],
            closed: false,
        });
        assert!(gap.unwrap_err().contains("does not start where"));
    }

    #[test]
    fn closest_point_on_lines_arcs_and_cubics() {
        let p = line_arc();
        assert!((p.closest([0.02, 0.005]) - 0.02).abs() < 1e-15);
        // On the arc at 45°: radial projection.
        let q = [0.05 + 0.03 * (PI / 4.0).cos(), 0.02 - 0.03 * (PI / 4.0).sin()];
        assert!((p.closest(q) - (0.05 + 0.02 * PI / 4.0)).abs() < 1e-12);
        let cubic = Path::compile(&PathDef {
            segments: vec![PathSeg::Cubic {
                p0: [0.0, 0.0],
                p1: [0.04, 0.0],
                t0: [0.04, 0.03],
                t1: [0.04, -0.03],
            }],
            closed: false,
        })
        .unwrap();
        let s = cubic.closest([0.02, 0.05]);
        let e = cubic.eval(s);
        let r = [e.c[0] - 0.02, e.c[1] - 0.05];
        assert!(dot(r, e.d1).abs() < 1e-12, "foot of the perpendicular");
    }

    #[test]
    fn corner_crossing_on_a_closed_square_includes_the_seam() {
        let pts = [[0.0, 0.0], [0.01, 0.0], [0.01, 0.01], [0.0, 0.01], [0.0, 0.0]];
        let p = Path::compile(&PathDef {
            segments: pts.windows(2).map(|w| PathSeg::Line { a: w[0], b: w[1] }).collect(),
            closed: true,
        })
        .unwrap();
        assert!(p.crosses_corner(0.009, 0.011));
        assert!(!p.crosses_corner(0.011, 0.019));
        assert!(p.crosses_corner(-0.001, 0.001), "seam corner at s = 0");
        assert!(p.crosses_corner(0.039, 0.041), "seam corner one lap on");
        assert!(!p.crosses_corner(0.041, 0.049));
        assert!(
            (p.eval(0.045).phi - (2.0 * PI)).abs() < 1e-12,
            "one lap adds a full turn"
        );
    }
}
