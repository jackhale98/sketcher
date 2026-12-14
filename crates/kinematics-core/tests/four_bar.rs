//! Four-bar crank-rocker fixture: solver vs closed form, both assembly branches.

use kinematics_core::{CompiledModel, SolveOptions, SolverModel, dof, solve_pose};
use serde::Deserialize;

#[derive(Deserialize)]
struct Dimensions {
    crank: f64,
    coupler: f64,
    rocker: f64,
    ground: f64,
}

#[derive(Deserialize)]
struct Tolerances {
    position: f64,
    angle: f64,
}

#[derive(Deserialize)]
struct Sample {
    input: f64,
    q: Vec<f64>,
}

#[derive(Deserialize)]
struct Branch {
    name: String,
    sign: f64,
    samples: Vec<Sample>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Fixture {
    dimensions: Dimensions,
    tolerances: Tolerances,
    model: SolverModel,
    branches: Vec<Branch>,
}

const FIXTURE: &str = include_str!("../../../fixtures/mechanisms/four-bar-crank-rocker.json");

fn fixture() -> Fixture {
    serde_json::from_str(FIXTURE).expect("fixture parses")
}

fn wrap(t: f64) -> f64 {
    t.sin().atan2(t.cos())
}

/// Independent closed form, used to check the fixture data itself.
fn closed_form(d: &Dimensions, theta2: f64, sign: f64) -> [f64; 9] {
    let (ax, ay) = (d.crank * theta2.cos(), d.crank * theta2.sin());
    let (ex, ey) = (d.ground - ax, -ay);
    let e = ex.hypot(ey);
    let cos_alpha = (d.coupler.powi(2) + e * e - d.rocker.powi(2)) / (2.0 * d.coupler * e);
    let theta3 = ey.atan2(ex) + sign * cos_alpha.acos();
    let (bx, by) = (ax + d.coupler * theta3.cos(), ay + d.coupler * theta3.sin());
    let theta4 = by.atan2(bx - d.ground);
    [
        0.0,
        0.0,
        wrap(theta2),
        ax,
        ay,
        wrap(theta3),
        d.ground,
        0.0,
        wrap(theta4),
    ]
}

fn assert_pose_close(got: &[f64], want: &[f64], tol: &Tolerances, ctx: &str) {
    for (i, (g, w)) in got.iter().zip(want).enumerate() {
        let err = if i % 3 == 2 { wrap(g - w).abs() } else { (g - w).abs() };
        let lim = if i % 3 == 2 { tol.angle } else { tol.position };
        assert!(err <= lim, "{ctx}: q[{i}] = {g}, expected {w} (err {err:e} > {lim:e})");
    }
}

#[test]
fn fixture_matches_independent_closed_form() {
    let f = fixture();
    for b in &f.branches {
        for s in &b.samples {
            let cf = closed_form(&f.dimensions, s.input, b.sign);
            assert_pose_close(&s.q, &cf, &f.tolerances, &format!("fixture {} @ {}", b.name, s.input));
        }
    }
}

#[test]
fn solves_from_rough_authored_pose() {
    let f = fixture();
    let m = CompiledModel::compile(&f.model).unwrap();
    let plus = f.branches.iter().find(|b| b.name == "plus").unwrap();
    // Sample 4 is 60°, the angle the rough authored pose was sketched at.
    let s = &plus.samples[4];
    let r = solve_pose(&m, &[s.input], m.initial_q(), &SolveOptions::default()).unwrap();
    assert!(r.status.converged, "{}", r.status.message);
    assert!(r.status.iterations <= 10, "took {} iterations", r.status.iterations);
    assert!(!r.status.singularity_warning);
    assert_eq!(r.status.rank, 9);
    assert!(r.status.redundant_constraints.is_empty());
    assert_pose_close(&r.q, &s.q, &f.tolerances, "rough start @60°");
}

#[test]
fn tracks_both_branches_through_full_cycle() {
    let f = fixture();
    let m = CompiledModel::compile(&f.model).unwrap();
    let opts = SolveOptions::default();
    for b in &f.branches {
        // Start each branch from its own first expected pose, then step through the cycle
        // using the previous solution as the guess (no branch switching allowed).
        // The cycle closes by continuing to 2π (not jumping back to 0), compared modulo 2π.
        let mut guess = b.samples[0].q.clone();
        let first = &b.samples[0];
        let steps = b
            .samples
            .iter()
            .map(|s| (s.input, &s.q))
            .chain(std::iter::once((first.input + 2.0 * std::f64::consts::PI, &first.q)));
        for (input, expected) in steps {
            let r = solve_pose(&m, &[input], &guess, &opts).unwrap();
            assert!(r.status.converged, "branch {} @ {input}: {}", b.name, r.status.message);
            assert!(
                r.status.iterations <= 6,
                "branch {} @ {input}: {} iterations",
                b.name,
                r.status.iterations
            );
            assert_pose_close(&r.q, expected, &f.tolerances, &format!("branch {} @ {input}", b.name));
            guess = r.q;
        }
    }
}

#[test]
fn dof_report_for_four_bar() {
    let f = fixture();
    let m = CompiledModel::compile(&f.model).unwrap();
    let q = &f.branches[0].samples[3].q;
    let d = dof(&m, q, &SolveOptions::default()).unwrap();
    assert_eq!(d.structural, 1);
    assert_eq!(d.numerical_mobility, 1);
    assert_eq!(d.free_after_drivers, 0);
    assert_eq!(d.redundant_equations, 0);
    assert!(d.redundant_constraints.is_empty());
}

#[test]
fn deterministic_for_identical_inputs() {
    let f = fixture();
    let m = CompiledModel::compile(&f.model).unwrap();
    let opts = SolveOptions::default();
    let a = solve_pose(&m, &[1.234], m.initial_q(), &opts).unwrap();
    let b = solve_pose(&m, &[1.234], m.initial_q(), &opts).unwrap();
    assert_eq!(a.status.iterations, b.status.iterations);
    for (x, y) in a.q.iter().zip(&b.q) {
        assert_eq!(x.to_bits(), y.to_bits());
    }
}

#[test]
fn unreachable_configuration_reports_conflict() {
    // Lengthen the ground link so the coupler + rocker cannot reach at crank angle π.
    let mut f = fixture();
    let kinematics_core::JointDef::Revolute(r) = &mut f.model.joints[3] else {
        panic!("joint 3 is a revolute");
    };
    r.point_b = [0.25, 0.0];
    let m = CompiledModel::compile(&f.model).unwrap();
    let r = solve_pose(&m, &[std::f64::consts::PI], m.initial_q(), &SolveOptions::default()).unwrap();
    assert!(!r.status.converged);
    assert!(r.status.residual_norm > 1e-3);
    // The loop cannot close: the revolutes around the loop are the unsatisfiable equations.
    assert!(!r.status.conflicting_constraints.is_empty(), "{:?}", r.status);
    assert!(
        r.status.conflicting_constraints.iter().all(|id| id.starts_with("j-")),
        "{:?}",
        r.status
    );
    assert!(r.status.message.starts_with("Did not converge"));
}
