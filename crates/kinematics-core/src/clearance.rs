//! Clearance between two bodies' geometry at a pose (plan §9.9).
//!
//! Geometry is reduced to world-space segments: segments and polylines exactly; circles and
//! arcs as inscribed polygons with chord error at most [`CURVE_TOLERANCE`] (the result states
//! it). This matches the app's TypeScript clearance (packages/app-core/src/clearance.ts) so
//! both report the same numbers. Broad phase: bounding boxes. The search is exact over the
//! segments; overlap is reported explicitly, never as a negative distance.

use crate::constraints::{pose_of, world_point};
use crate::error::SolverError;
use crate::model::{BodyIdx, CompiledModel, Geom};
use crate::solver::{check_finite, check_len};

/// Chord error used to polygonise circles and arcs (m).
pub const CURVE_TOLERANCE: f64 = 1e-5;

#[derive(Debug, Clone, PartialEq)]
pub struct ClearanceResult {
    /// Minimum distance (m); 0 when the bodies overlap.
    pub distance: f64,
    pub overlap: bool,
    /// Closest points on body A and body B (world, m).
    pub a: [f64; 2],
    pub b: [f64; 2],
    /// Geometric tolerance of the reduction (m).
    pub tolerance: f64,
}

#[derive(Debug, Clone, Copy)]
struct Seg {
    a: [f64; 2],
    b: [f64; 2],
}

#[derive(Debug, Clone, Copy)]
struct Box2 {
    lo: [f64; 2],
    hi: [f64; 2],
}

impl Seg {
    fn bbox(&self) -> Box2 {
        Box2 {
            lo: [self.a[0].min(self.b[0]), self.a[1].min(self.b[1])],
            hi: [self.a[0].max(self.b[0]), self.a[1].max(self.b[1])],
        }
    }
}

fn gap(p: &Box2, q: &Box2) -> f64 {
    let dx = (p.lo[0] - q.hi[0]).max(q.lo[0] - p.hi[0]).max(0.0);
    let dy = (p.lo[1] - q.hi[1]).max(q.lo[1] - p.hi[1]).max(0.0);
    dx.hypot(dy)
}

fn arc_segments(c: [f64; 2], r: f64, start: f64, sweep: f64, out: &mut Vec<[f64; 2]>) {
    // Chord error r(1 − cos(Δ/2)) ≤ tol.
    let max_step = if CURVE_TOLERANCE >= r {
        std::f64::consts::PI / 2.0
    } else {
        2.0 * (1.0 - CURVE_TOLERANCE / r).acos()
    };
    let k = ((sweep.abs() / max_step).ceil() as usize).max(1);
    for i in 0..=k {
        let t = start + sweep * (i as f64) / (k as f64);
        out.push([c[0] + r * t.cos(), c[1] + r * t.sin()]);
    }
}

fn world_segments(geoms: &[Geom], pose: (f64, f64, f64)) -> Vec<Seg> {
    let (x, y, th) = pose;
    let w = |p: [f64; 2]| world_point(x, y, th, p);
    let mut segs = Vec::new();
    let chain = |pts: &[[f64; 2]], segs: &mut Vec<Seg>| {
        if pts.len() == 1 {
            let p = w(pts[0]);
            segs.push(Seg { a: p, b: p });
        }
        for p in pts.windows(2) {
            segs.push(Seg { a: w(p[0]), b: w(p[1]) });
        }
    };
    for g in geoms {
        match g {
            Geom::Segment { a, b } => chain(&[*a, *b], &mut segs),
            Geom::Circle { center, radius } => {
                let mut pts = Vec::new();
                arc_segments(*center, *radius, 0.0, 2.0 * std::f64::consts::PI, &mut pts);
                chain(&pts, &mut segs);
            }
            Geom::Arc {
                center,
                radius,
                start,
                sweep,
            } => {
                let mut pts = Vec::new();
                arc_segments(*center, *radius, *start, *sweep, &mut pts);
                chain(&pts, &mut segs);
            }
            Geom::Polyline { points, closed } => {
                let mut pts = points.clone();
                if *closed && pts.len() > 2 {
                    pts.push(pts[0]);
                }
                chain(&pts, &mut segs);
            }
        }
    }
    segs
}

fn closest_on(p: [f64; 2], s: &Seg) -> [f64; 2] {
    let d = [s.b[0] - s.a[0], s.b[1] - s.a[1]];
    let l2 = d[0] * d[0] + d[1] * d[1];
    let t = if l2 == 0.0 {
        0.0
    } else {
        (((p[0] - s.a[0]) * d[0] + (p[1] - s.a[1]) * d[1]) / l2).clamp(0.0, 1.0)
    };
    [s.a[0] + t * d[0], s.a[1] + t * d[1]]
}

fn intersect(p: &Seg, q: &Seg) -> Option<[f64; 2]> {
    let r = [p.b[0] - p.a[0], p.b[1] - p.a[1]];
    let s = [q.b[0] - q.a[0], q.b[1] - q.a[1]];
    let den = r[0] * s[1] - r[1] * s[0];
    if den.abs() < 1e-30 {
        return None;
    }
    let qp = [q.a[0] - p.a[0], q.a[1] - p.a[1]];
    let t = (qp[0] * s[1] - qp[1] * s[0]) / den;
    let u = (qp[0] * r[1] - qp[1] * r[0]) / den;
    if !(0.0..=1.0).contains(&t) || !(0.0..=1.0).contains(&u) {
        return None;
    }
    Some([p.a[0] + t * r[0], p.a[1] + t * r[1]])
}

/// Distance and closest points between two segments.
fn seg_seg(p: &Seg, q: &Seg) -> (f64, [f64; 2], [f64; 2]) {
    if let Some(x) = intersect(p, q) {
        return (0.0, x, x);
    }
    let mut best = (f64::INFINITY, [0.0; 2], [0.0; 2]);
    for (pt, other, p_is_a) in [(p.a, q, true), (p.b, q, true), (q.a, p, false), (q.b, p, false)] {
        let c = closest_on(pt, other);
        let d = (c[0] - pt[0]).hypot(c[1] - pt[1]);
        if d < best.0 {
            best = if p_is_a { (d, pt, c) } else { (d, c, pt) };
        }
    }
    best
}

fn geometry_of(model: &CompiledModel, b: BodyIdx) -> &[Geom] {
    match b {
        BodyIdx::Ground => &model.ground_geometry,
        BodyIdx::Moving(i) => &model.geometry[i],
    }
}

/// Clearance between bodies `body_a` and `body_b` at pose `q`; `None` when either has no
/// geometry.
pub fn clearance(
    model: &CompiledModel,
    q: &[f64],
    body_a: &str,
    body_b: &str,
) -> Result<Option<ClearanceResult>, SolverError> {
    check_len("pose", model.n_coords(), q.len())?;
    check_finite("pose", q)?;
    let resolve = |id: &str| {
        model
            .body(id)
            .ok_or_else(|| SolverError::InvalidModel(format!("clearance references unknown body '{id}'")))
    };
    let ia = resolve(body_a)?;
    let ib = resolve(body_b)?;
    let sa = world_segments(geometry_of(model, ia), pose_of(model, q, ia));
    let sb = world_segments(geometry_of(model, ib), pose_of(model, q, ib));
    if sa.is_empty() || sb.is_empty() {
        return Ok(None);
    }
    let boxes_b: Vec<Box2> = sb.iter().map(Seg::bbox).collect();
    let all_b = boxes_b.iter().fold(boxes_b[0], |acc, b| Box2 {
        lo: [acc.lo[0].min(b.lo[0]), acc.lo[1].min(b.lo[1])],
        hi: [acc.hi[0].max(b.hi[0]), acc.hi[1].max(b.hi[1])],
    });
    // A's segments nearest-first; stop once no remaining one can beat the best distance.
    let mut order: Vec<(f64, usize, Box2)> = sa
        .iter()
        .enumerate()
        .map(|(i, s)| {
            let bx = s.bbox();
            (gap(&bx, &all_b), i, bx)
        })
        .collect();
    order.sort_by(|x, y| x.0.total_cmp(&y.0).then(x.1.cmp(&y.1)));
    let mut best = (f64::INFINITY, [0.0; 2], [0.0; 2]);
    let mut overlap = false;
    for (g, i, bx) in &order {
        if *g > best.0 {
            break;
        }
        for (k, s) in sb.iter().enumerate() {
            if gap(bx, &boxes_b[k]) > best.0 {
                continue;
            }
            let r = seg_seg(&sa[*i], s);
            if r.0 < best.0 {
                best = r;
            }
            if r.0 == 0.0 {
                overlap = true;
            }
        }
    }
    Ok(Some(ClearanceResult {
        distance: if overlap { 0.0 } else { best.0 },
        overlap,
        a: best.1,
        b: best.2,
        tolerance: CURVE_TOLERANCE,
    }))
}
