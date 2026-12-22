//! Regressions for failures that used to be hidden, false or fatal: singular stops of redundant
//! mechanisms, near-dead-centre starts, unnamed redundancy, NaN poses, dead zones between
//! samples, the seam of a closed path, and the closest point on a cubic.

use std::f64::consts::{PI, TAU};

use kinematics_core::{
    BranchEvent, CompiledModel, Path, PathDef, PathSeg, SampleSpec, SolveOptions, SolverError, SolverModel,
    accelerations, clearance, dof, sample, solve_pose, velocities,
};
use serde_json::{Value, json};

fn compile(v: Value) -> CompiledModel {
    CompiledModel::compile(&SolverModel::from_json(&v.to_string()).unwrap()).unwrap()
}

fn opts() -> SolveOptions {
    SolveOptions::default()
}

fn turn(from: f64, steps: usize) -> SampleSpec {
    SampleSpec {
        inputs: (0..=steps).map(|k| from + TAU * k as f64 / steps as f64).collect(),
        ..Default::default()
    }
}

const CRANK: f64 = 0.03;

/// Equal parallel cranks at `pivots` carrying one rod; the first is driven.
fn parallel_cranks(pivots: &[[f64; 2]], th: f64) -> CompiledModel {
    let mut bodies = vec![];
    let mut joints = vec![];
    for (i, p) in pivots.iter().enumerate() {
        bodies.push(json!({"id": format!("c{i}"), "pose": {"x": p[0], "y": p[1], "theta": th}}));
        joints.push(
            json!({"kind": "revolute", "id": format!("g{i}"), "bodyA": "g", "bodyB": format!("c{i}"),
            "pointA": p, "pointB": [0, 0]}),
        );
        joints.push(
            json!({"kind": "revolute", "id": format!("k{i}"), "bodyA": format!("c{i}"), "bodyB": "rod",
            "pointA": [CRANK, 0], "pointB": p}),
        );
    }
    bodies.push(json!({"id": "rod", "pose": {"x": CRANK * th.cos(), "y": CRANK * th.sin(), "theta": 0}}));
    compile(json!({"ground": {"id": "g"}, "bodies": bodies, "joints": joints,
        "drivers": [{"id": "d", "jointId": "g0", "coordinate": "angle"}]}))
}

/// The true pose of the parallel cranks at angle `a`.
fn cranks_at(pivots: &[[f64; 2]], a: f64) -> Vec<f64> {
    let mut q: Vec<f64> = pivots.iter().flat_map(|p| [p[0], p[1], a]).collect();
    q.extend([CRANK * a.cos(), CRANK * a.sin(), 0.0]);
    q
}

/// A third crank out of line with the other two carries the linkage through the change point:
/// no pose of the lap is singular, so none may stop it.
#[test]
fn a_redundant_crank_takes_the_linkage_through_the_change_point() {
    for (x3, y3) in [
        (0.0703, 0.0582),
        (0.05, 0.06),
        (-0.03, 0.05),
        (0.15, -0.07),
        (0.05, 0.02),
    ] {
        for th in [0.0, 0.7, 2.0, 5.56] {
            for steps in [72, 24, 8] {
                let pivots = [[0.0, 0.0], [0.1, -0.001], [x3, y3]];
                let m = parallel_cranks(&pivots, th);
                let r = sample(&m, &turn(th, steps), m.initial_q(), &opts()).unwrap();
                let ctx = format!("({x3}, {y3}) from {th} in {steps}: {}", r.status.message);
                assert!(r.status.converged, "{ctx}");
                for k in 0..=steps {
                    let want = cranks_at(&pivots, th + TAU * k as f64 / steps as f64);
                    let got = &r.q[k * 12..k * 12 + 12];
                    for (a, b) in got.iter().zip(&want) {
                        assert!((a - b).abs() < 1e-8, "{ctx}: sample {k}: {a} vs {b}");
                    }
                }
            }
        }
    }
}

/// Two cranks, or a third in line with them, are singular where they line up with the rod: the
/// sampler still stops there, redundant or not.
#[test]
fn cranks_in_line_still_stop_at_the_change_point() {
    let in_line = [[0.0, 0.0], [0.1, 0.0], [0.04, 0.0]];
    for pivots in [&in_line[..2], &in_line[..]] {
        for steps in [73, 25] {
            let th = 0.5;
            let m = parallel_cranks(pivots, th);
            let r = sample(&m, &turn(th, steps), m.initial_q(), &opts()).unwrap();
            assert_eq!(
                r.status.branch_event,
                Some(BranchEvent::StoppedAtSingularity),
                "{} cranks: {}",
                pivots.len(),
                r.status.message
            );
            // Lined up at 180°.
            let k = ((PI - th) / (TAU / steps as f64)).ceil() as usize;
            assert_eq!(r.stopped_at, Some(k));
        }
    }
}

#[test]
fn redundant_equations_are_named_at_every_pose() {
    let pivots = [[0.0, 0.0], [0.1, 0.0], [0.05, 0.06]];
    let m = parallel_cranks(&pivots, 0.5);
    for k in 0..360 {
        let q = cranks_at(&pivots, TAU * k as f64 / 360.0);
        let d = dof(&m, &q, &opts()).unwrap();
        assert_eq!(d.redundant_equations, 1);
        assert!(!d.redundant_constraints.is_empty(), "at {k}°: {d:?}");
        // The driver turns one crank: it has no part in the redundancy.
        assert!(!d.redundant_constraints.contains(&"d".to_string()), "{d:?}");
    }
}

/// Slider-crank driven at the slider, the crank `th` off its dead centre.
fn slider_crank(th: f64) -> CompiledModel {
    let (r, l) = (0.03, 0.07);
    let phi = -(r * th.sin() / l).asin();
    compile(json!({"ground": {"id": "g"}, "bodies": [
        {"id": "crank", "pose": {"x": 0, "y": 0, "theta": th}},
        {"id": "rod", "pose": {"x": r * th.cos(), "y": r * th.sin(), "theta": phi}},
        {"id": "slider", "pose": {"x": r * th.cos() + l * phi.cos(), "y": 0, "theta": 0}}],
      "joints": [
        {"kind": "revolute", "id": "a", "bodyA": "g", "bodyB": "crank", "pointA": [0, 0], "pointB": [0, 0]},
        {"kind": "revolute", "id": "b", "bodyA": "crank", "bodyB": "rod", "pointA": [r, 0], "pointB": [0, 0]},
        {"kind": "revolute", "id": "c", "bodyA": "rod", "bodyB": "slider", "pointA": [l, 0], "pointB": [0, 0]},
        {"kind": "prismatic", "id": "d", "bodyA": "g", "bodyB": "slider", "pointA": [0, 0], "pointB": [0, 0],
         "axisAngle": 0, "relativeAngle": 0}],
      "drivers": [{"id": "push", "jointId": "d", "coordinate": "displacement"}]}))
}

#[test]
fn a_start_next_to_a_dead_centre_is_sampled_or_reported() {
    for e in 1..=10 {
        for f in [1.0, 1.12, 1.41, 1.58, 1.88, 2.0, 2.51, 3.0, 3.55, 4.73, 5.0, 7.08] {
            let th = f * 10f64.powi(-e);
            let m = slider_crank(th);
            let x = m.initial_q()[6];
            let spec = SampleSpec {
                inputs: (0..=10).map(|k| x - 0.001 * k as f64).collect(),
                ..Default::default()
            };
            let r = sample(&m, &spec, m.initial_q(), &opts()).unwrap();
            assert_eq!(r.codes[0], 0, "θ = {th:e}: {}", r.status.message);
            assert!(r.status.converged || r.status.branch_event.is_some(), "θ = {th:e}");
            // Whatever is reported solved has the crank turning on from where it was: not to the
            // other side of the dead centre, and without whole turns made up on the way.
            for k in (0..=10).take_while(|&k| r.codes[k] == 0) {
                let (x, got) = (r.q[k * 9 + 6], r.q[k * 9 + 2]);
                let want = ((x * x + 0.03 * 0.03 - 0.07 * 0.07) / (2.0 * x * 0.03))
                    .clamp(-1.0, 1.0)
                    .acos();
                assert!((got - want).abs() < 1e-6, "θ = {th:e}, sample {k}: {got} for {want}");
            }
            if th > 0.01 {
                assert!(r.status.converged, "θ = {th:e}: {}", r.status.message);
            }
        }
    }
}

#[test]
fn non_finite_poses_are_answered_not_iterated_on() {
    let m = slider_crank(0.5);
    let q = m.initial_q().to_vec();
    for bad in [f64::NAN, f64::INFINITY] {
        let mut b = q.clone();
        b[4] = bad;
        assert!(matches!(dof(&m, &b, &opts()), Err(SolverError::NonFinite { .. })));
        assert!(matches!(
            clearance(&m, &b, "crank", "rod"),
            Err(SolverError::NonFinite { .. })
        ));
        for r in [
            velocities(&m, &b, &[1.0], &opts()).unwrap(),
            velocities(&m, &q, &[bad], &opts()).unwrap(),
            accelerations(&m, &b, &q, &[0.0], &opts()).unwrap(),
            accelerations(&m, &q, &b, &[0.0], &opts()).unwrap(),
            accelerations(&m, &q, &q, &[bad], &opts()).unwrap(),
        ] {
            assert!(!r.status.converged);
            assert!(r.status.message.contains("non-finite"), "{}", r.status.message);
            assert!(r.rates.len() == 9 && r.rates.iter().all(|v| v.is_nan()));
        }
    }
}

/// Four-bars whose crank cannot make a full turn: however coarse the samples, the sampler may
/// not report the turn as solved.
#[test]
fn a_dead_zone_between_coarse_samples_is_not_stepped_over() {
    // (a, b, c, d, crank angle): found by comparing coarse and fine sampling of random linkages.
    let cases = [
        (0.0736, 0.0830, 0.0854, 0.0729, 0.9808, 24),
        (0.0654, 0.0889, 0.0962, 0.0600, 5.6097, 24),
        (0.0179, 0.0713, 0.0632, 0.0141, 3.571, 3),
        (0.0537, 0.0948, 0.0775, 0.0415, 0.541, 3),
    ];
    for (a, b, c, d, th, steps) in cases {
        for side in [1.0, -1.0] {
            let p: [f64; 2] = [a * f64::cos(th), a * f64::sin(th)];
            let e = [d - p[0], -p[1]];
            let dd = e[0].hypot(e[1]);
            let be = e[1].atan2(e[0]) + side * ((b * b + dd * dd - c * c) / (2.0 * b * dd)).acos();
            let pc = [p[0] + b * be.cos(), p[1] + b * be.sin()];
            let m = compile(json!({"ground": {"id": "g"}, "bodies": [
                {"id": "1", "pose": {"x": 0, "y": 0, "theta": th}},
                {"id": "2", "pose": {"x": p[0], "y": p[1], "theta": be}},
                {"id": "3", "pose": {"x": d, "y": 0, "theta": pc[1].atan2(pc[0] - d)}}],
              "joints": [
                {"kind": "revolute", "id": "a", "bodyA": "g", "bodyB": "1", "pointA": [0, 0], "pointB": [0, 0]},
                {"kind": "revolute", "id": "b", "bodyA": "1", "bodyB": "2", "pointA": [a, 0], "pointB": [0, 0]},
                {"kind": "revolute", "id": "c", "bodyA": "2", "bodyB": "3", "pointA": [b, 0], "pointB": [c, 0]},
                {"kind": "revolute", "id": "d", "bodyA": "g", "bodyB": "3", "pointA": [d, 0], "pointB": [0, 0]}],
              "drivers": [{"id": "x", "jointId": "a", "coordinate": "angle"}]}));
            let r = sample(&m, &turn(th, steps), m.initial_q(), &opts()).unwrap();
            assert!(!r.status.converged, "a={a} b={b} c={c} d={d}: {}", r.status.message);
        }
    }
}

/// A limited stretch of a closed track lies where it lies, also across the seam and on any lap.
#[test]
fn a_range_across_the_seam_of_a_closed_path() {
    let r = 0.05;
    let at = |angle: f64, min: f64, max: f64| {
        let m = compile(json!({"ground": {"id": "g"},
            "bodies": [{"id": "a", "pose": {"x": r * angle.cos(), "y": r * angle.sin(), "theta": 0}}],
            "joints": [{"kind": "pinOnPath", "id": "p", "bodyA": "g", "bodyB": "a",
                "path": {"segments": [{"kind": "arc", "center": [0, 0], "radius": r, "start": 0, "sweep": TAU}],
                         "closed": true},
                "pin": [0, 0], "orientation": "fixed", "relativeAngle": 0, "limits": {"min": min, "max": max}}]}));
        let v = solve_pose(&m, &[], m.initial_q(), &opts())
            .unwrap()
            .status
            .limit_violations;
        v.into_iter().map(|v| v.limit).collect::<Vec<_>>()
    };
    assert!(at(-0.2, -0.02, 0.02).is_empty(), "10 mm before the seam");
    assert!(at(0.2, -0.02, 0.02).is_empty(), "10 mm after it");
    assert_eq!(at(-0.6, -0.02, 0.02), ["min"], "30 mm before it");
    assert_eq!(at(0.6, -0.02, 0.02), ["max"], "30 mm after it");
    // A range of a lap or more counts laps: the pin starts on the first.
    assert!(at(-0.2, 0.0, 2.0 * TAU * r).is_empty());
}

#[test]
fn closest_point_on_a_cubic_is_never_worse_than_its_samples() {
    let k = PI / 2.0 * 0.05;
    let path = Path::compile(&PathDef {
        segments: vec![PathSeg::Cubic {
            p0: [0.05, 0.0],
            p1: [0.0, 0.05],
            t0: [0.0, k],
            t1: [-k, 0.0],
        }],
        closed: false,
    })
    .unwrap();
    for i in 0..60 {
        for j in 0..60 {
            let p = [-0.06 + 0.002 * i as f64, -0.06 + 0.002 * j as f64];
            let dist = |s: f64| {
                let c = path.eval(s).c;
                (c[0] - p[0]).hypot(c[1] - p[1])
            };
            let best = (0..=400)
                .map(|k| dist(path.length() * k as f64 / 400.0))
                .fold(f64::INFINITY, f64::min);
            assert!(dist(path.closest(p)) <= best + 1e-9, "at {p:?}");
        }
    }
}
