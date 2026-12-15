//! Every mechanism fixture (plan §9.10): sampled poses, velocities and accelerations against the
//! independently computed expected values, validity codes, stop behaviour, and fixture-specific
//! checks. Expected values come from scripts/gen_mechanism_fixtures.py,
//! scripts/gen_fourbar_fixture.py and scripts/gen_path_fixtures.py, never from this solver.

use kinematics_core::{
    BranchEvent, CURVE_TOLERANCE, CompiledModel, JointDef, SAMPLE_LIMIT, SAMPLE_UNSOLVED, SAMPLE_VALID, SampleSpec,
    SolveOptions, SolverModel, clearance, dof, sample, solve_pose,
};
use serde::Deserialize;
use serde_json::Value;

const FIXTURES: &[(&str, &str)] = &[
    (
        "four-bar-crank-rocker",
        include_str!("../../../fixtures/mechanisms/four-bar-crank-rocker.json"),
    ),
    (
        "slider-crank",
        include_str!("../../../fixtures/mechanisms/slider-crank.json"),
    ),
    (
        "slider-crank-offset",
        include_str!("../../../fixtures/mechanisms/slider-crank-offset.json"),
    ),
    (
        "gear-pair-external",
        include_str!("../../../fixtures/mechanisms/gear-pair-external.json"),
    ),
    (
        "gear-pair-internal",
        include_str!("../../../fixtures/mechanisms/gear-pair-internal.json"),
    ),
    (
        "quick-return",
        include_str!("../../../fixtures/mechanisms/quick-return.json"),
    ),
    (
        "compound-gripper",
        include_str!("../../../fixtures/mechanisms/compound-gripper.json"),
    ),
    (
        "four-bar-change-point",
        include_str!("../../../fixtures/mechanisms/four-bar-change-point.json"),
    ),
    (
        "parallel-cranks-redundant",
        include_str!("../../../fixtures/mechanisms/parallel-cranks-redundant.json"),
    ),
    (
        "free-body-sweep-clearance",
        include_str!("../../../fixtures/mechanisms/free-body-sweep-clearance.json"),
    ),
    (
        "path-sweep-line-arc-tangent",
        include_str!("../../../fixtures/mechanisms/path-sweep-line-arc-tangent.json"),
    ),
    (
        "path-sweep-cubic-tangent",
        include_str!("../../../fixtures/mechanisms/path-sweep-cubic-tangent.json"),
    ),
    (
        "path-sweep-cubic-fixed",
        include_str!("../../../fixtures/mechanisms/path-sweep-cubic-fixed.json"),
    ),
    (
        "path-on-turning-disc-closed",
        include_str!("../../../fixtures/mechanisms/path-on-turning-disc-closed.json"),
    ),
    (
        "path-curved-slot-lever",
        include_str!("../../../fixtures/mechanisms/path-curved-slot-lever.json"),
    ),
];

#[derive(Deserialize)]
struct Tolerances {
    position: f64,
    angle: f64,
    velocity: f64,
    acceleration: f64,
}

#[derive(Deserialize)]
struct Expected {
    code: u8,
    q: Option<Vec<f64>>,
    qd: Option<Vec<f64>>,
    qdd: Option<Vec<f64>>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ExpectStop {
    branch_event: BranchEvent,
    input: f64,
    window: f64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Case {
    name: String,
    start: Vec<f64>,
    stop_on_limit: bool,
    inputs: Vec<Vec<f64>>,
    input_rates: Vec<Vec<f64>>,
    input_accels: Vec<Vec<f64>>,
    expected: Vec<Expected>,
    expect_stop: Option<ExpectStop>,
}

#[derive(Deserialize)]
struct Fixture {
    tolerances: Tolerances,
    model: SolverModel,
    cases: Vec<Case>,
    #[serde(default)]
    checks: Value,
}

fn load(name: &str) -> Fixture {
    let text = FIXTURES.iter().find(|(n, _)| *n == name).expect("listed").1;
    serde_json::from_str(text).unwrap_or_else(|e| panic!("{name}: {e}"))
}

fn wrap(t: f64) -> f64 {
    t.sin().atan2(t.cos())
}

/// Compare a coordinate vector. Poses: positions absolutely, angles modulo 2π. Rates
/// (`relative`): tolerance × max(1, |expected|), as documented in the fixture generator.
/// `body_coords` = 3 × moving bodies; later columns are path coordinates (lengths).
fn compare(
    label: &str,
    got: &[f64],
    want: &[f64],
    body_coords: usize,
    (pos_tol, ang_tol): (f64, f64),
    relative: bool,
) -> Result<(), String> {
    assert_eq!(got.len(), want.len(), "{label}: coordinate count");
    for (c, (g, w)) in got.iter().zip(want).enumerate() {
        let is_angle = c < body_coords && c % 3 == 2;
        let err = if is_angle && !relative {
            wrap(g - w).abs()
        } else {
            (g - w).abs()
        };
        let base = if is_angle { ang_tol } else { pos_tol };
        let tol = if relative { base * w.abs().max(1.0) } else { base };
        if err.is_nan() || err > tol {
            return Err(format!(
                "{label} coord {c}: got {g:.15}, want {w:.15} (err {err:.2e} > {tol:.0e})"
            ));
        }
    }
    Ok(())
}

fn run_case(name: &str, f: &Fixture, c: &Case) {
    let m = CompiledModel::compile(&f.model).unwrap_or_else(|e| panic!("{name}: {e}"));
    let flat = |v: &Vec<Vec<f64>>| v.iter().flatten().copied().collect::<Vec<f64>>();
    let spec = SampleSpec {
        inputs: flat(&c.inputs),
        input_rates: Some(flat(&c.input_rates)),
        input_accels: Some(flat(&c.input_accels)),
        stop_on_limit: c.stop_on_limit,
    };
    let r = sample(&m, &spec, &c.start, &SolveOptions::default()).unwrap();
    let n = m.n_coords();
    let nb = 3 * f.model.bodies.len();
    let t = &f.tolerances;
    let label = format!("{name}/{}", c.name);
    let qd = r.qd.as_ref().unwrap();
    let qdd = r.qdd.as_ref().unwrap();

    match &c.expect_stop {
        Some(s) => {
            assert_eq!(
                r.status.branch_event,
                Some(s.branch_event),
                "{label}: {}",
                r.status.message
            );
            let k = r
                .stopped_at
                .unwrap_or_else(|| panic!("{label}: expected a stop; {}", r.status.message));
            let u = c.inputs[k][0];
            assert!(
                (u - s.input).abs() <= s.window,
                "{label}: stopped at sample {k} (input {u}), expected near {} ± {}",
                s.input,
                s.window
            );
            assert!(
                r.codes[k..].iter().all(|&x| x == SAMPLE_UNSOLVED),
                "{label}: samples after the stop must be unsolved"
            );
            assert!(
                r.q[k * n..].iter().all(|v| v.is_nan()),
                "{label}: unsolved rows are NaN"
            );
        }
        None => {
            let first_limit = c.expected.iter().position(|e| e.code == SAMPLE_LIMIT);
            if c.stop_on_limit && first_limit.is_some_and(|k| k + 1 < c.expected.len()) {
                assert_eq!(
                    r.stopped_at,
                    first_limit.map(|k| k + 1),
                    "{label}: {}",
                    r.status.message
                );
                assert_eq!(r.status.branch_event, None);
            } else {
                assert_eq!(r.stopped_at, None, "{label}: {}", r.status.message);
                assert!(r.status.converged);
            }
        }
    }

    let mut compared = 0;
    for (k, e) in c.expected.iter().enumerate() {
        let near_stop = c
            .expect_stop
            .as_ref()
            .is_some_and(|s| (c.inputs[k][0] - s.input).abs() <= s.window);
        if near_stop {
            continue; // the sampler may stop anywhere in the window
        }
        assert_eq!(r.codes[k], e.code, "{label} sample {k}: code");
        if e.code == SAMPLE_UNSOLVED {
            continue;
        }
        let row = k * n..(k + 1) * n;
        let check = compare(
            &format!("{label} sample {k} q"),
            &r.q[row.clone()],
            e.q.as_ref().unwrap(),
            nb,
            (t.position, t.angle),
            false,
        )
        .and_then(|_| {
            compare(
                &format!("{label} sample {k} qd"),
                &qd[row.clone()],
                e.qd.as_ref().unwrap(),
                nb,
                (t.velocity, t.velocity),
                true,
            )
        })
        .and_then(|_| {
            compare(
                &format!("{label} sample {k} qdd"),
                &qdd[row.clone()],
                e.qdd.as_ref().unwrap(),
                nb,
                (t.acceleration, t.acceleration),
                true,
            )
        });
        if let Err(msg) = check {
            panic!("{msg}");
        }
        compared += 1;
    }
    assert!(compared > 0, "{label}: nothing compared");
}

#[test]
fn every_fixture_samples_to_its_expected_values() {
    for (name, _) in FIXTURES {
        let f = load(name);
        for c in &f.cases {
            run_case(name, &f, c);
        }
    }
}

#[test]
fn sampling_is_deterministic() {
    let f = load("compound-gripper");
    let m = CompiledModel::compile(&f.model).unwrap();
    let c = &f.cases[0];
    let spec = SampleSpec {
        inputs: c.inputs.iter().flatten().copied().collect(),
        ..Default::default()
    };
    let a = sample(&m, &spec, &c.start, &SolveOptions::default()).unwrap();
    let b = sample(&m, &spec, &c.start, &SolveOptions::default()).unwrap();
    assert_eq!(
        a.q.iter().map(|v| v.to_bits()).collect::<Vec<_>>(),
        b.q.iter().map(|v| v.to_bits()).collect::<Vec<_>>()
    );
}

#[test]
fn change_point_pose_is_reported_singular() {
    let f = load("four-bar-change-point");
    let m = CompiledModel::compile(&f.model).unwrap();
    let q: Vec<f64> = serde_json::from_value(f.checks["singularPose"].clone()).unwrap();
    let r = solve_pose(&m, &[0.0], &q, &SolveOptions::default()).unwrap();
    assert!(r.status.converged, "{}", r.status.message);
    assert!(r.status.singularity_warning, "{}", r.status.message);
    assert!(r.status.rank < m.n_coords());
    let d = dof(&m, &q, &SolveOptions::default()).unwrap();
    assert!(d.free_after_drivers >= 1, "{d:?}");
}

#[test]
fn redundant_parallel_cranks_solve_and_report() {
    let f = load("parallel-cranks-redundant");
    let m = CompiledModel::compile(&f.model).unwrap();
    let c = &f.cases[0];
    let q = c.expected[5].q.clone().unwrap();
    let o = SolveOptions::default();
    let d = dof(&m, &q, &o).unwrap();
    assert_eq!(d.structural, f.checks["structuralDof"].as_i64().unwrap());
    assert_eq!(
        d.numerical_mobility as u64,
        f.checks["numericalMobility"].as_u64().unwrap()
    );
    assert_eq!(
        d.redundant_equations as u64,
        f.checks["redundantEquations"].as_u64().unwrap()
    );
    let r = solve_pose(&m, &c.inputs[5], &c.start, &o).unwrap();
    assert!(r.status.converged, "{}", r.status.message);
    assert!(!r.status.redundant_constraints.is_empty(), "{}", r.status.message);
    assert!(r.status.message.contains("redundant"), "{}", r.status.message);

    // Lengthen one crank by 5%: the equations can no longer all hold.
    let mut model = f.model.clone();
    let bad = &f.checks["inconsistent"];
    for j in &mut model.joints {
        if let JointDef::Revolute(rj) = j
            && rj.id == bad["joint"].as_str().unwrap()
        {
            rj.point_a = serde_json::from_value(bad["pointA"].clone()).unwrap();
        }
    }
    let m2 = CompiledModel::compile(&model).unwrap();
    let r2 = solve_pose(&m2, &c.inputs[5], &q, &o).unwrap();
    assert!(!r2.status.converged, "{}", r2.status.message);
    assert!(!r2.status.conflicting_constraints.is_empty(), "{}", r2.status.message);
}

#[test]
fn gripper_structural_dof() {
    let f = load("compound-gripper");
    let m = CompiledModel::compile(&f.model).unwrap();
    let q = f.cases[0].expected[0].q.clone().unwrap();
    let d = dof(&m, &q, &SolveOptions::default()).unwrap();
    assert_eq!(d.structural, f.checks["structuralDof"].as_i64().unwrap());
    assert_eq!(d.numerical_mobility, 1);
    assert_eq!(d.free_after_drivers, 0);
}

#[test]
fn sweep_clearance_matches_analytic_distances() {
    let f = load("free-body-sweep-clearance");
    let m = CompiledModel::compile(&f.model).unwrap();
    let c = &f.cases[0];
    let spec = SampleSpec {
        inputs: c.inputs.iter().flatten().copied().collect(),
        ..Default::default()
    };
    let r = sample(&m, &spec, &c.start, &SolveOptions::default()).unwrap();
    assert!(r.codes.iter().all(|&x| x == SAMPLE_VALID));
    let chk = &f.checks["clearance"];
    let want: Vec<f64> = serde_json::from_value(chk["values"].clone()).unwrap();
    let n = m.n_coords();
    let mut min = (f64::INFINITY, 0);
    for (k, w) in want.iter().enumerate() {
        let got = clearance(
            &m,
            &r.q[k * n..(k + 1) * n],
            chk["bodyA"].as_str().unwrap(),
            chk["bodyB"].as_str().unwrap(),
        )
        .unwrap()
        .unwrap();
        // The circle is an inscribed polygon: never closer than the true circle, at most the
        // chord tolerance farther.
        assert!(
            got.distance >= w - 1e-12 && got.distance <= w + CURVE_TOLERANCE,
            "sample {k}: {} vs {w}",
            got.distance
        );
        assert!(!got.overlap);
        if got.distance < min.0 {
            min = (got.distance, k);
        }
    }
    assert_eq!(min.1 as u64, chk["minIndex"].as_u64().unwrap());
    assert!((min.0 - chk["min"].as_f64().unwrap()).abs() <= CURVE_TOLERANCE);
}
