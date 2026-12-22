//! Drag solving (plan §9.6), clearance (§9.9), limits in single solves, and rates at singular
//! poses.

use kinematics_core::constraints::{eval_residual, world_point};
use kinematics_core::{
    BodyDef, CompiledModel, DragTarget, Geom, GroundDef, JointDef, Pose2, PrismaticDef, RevoluteDef, SolveOptions,
    SolverError, SolverModel, clearance, drag_solve, solve_pose, velocities,
};
use serde_json::Value;

fn fixture(name: &str) -> (SolverModel, Value) {
    let text = std::fs::read_to_string(format!(
        "{}/../../fixtures/mechanisms/{name}.json",
        env!("CARGO_MANIFEST_DIR")
    ))
    .unwrap();
    let v: Value = serde_json::from_str(&text).unwrap();
    (serde_json::from_value(v["model"].clone()).unwrap(), v)
}

fn expected_q(v: &Value, case: usize, k: usize) -> Vec<f64> {
    serde_json::from_value(v["cases"][case]["expected"][k]["q"].clone()).unwrap()
}

fn max_abs(v: &[f64]) -> f64 {
    v.iter().fold(0.0, |a, b| a.max(b.abs()))
}

#[test]
fn drag_four_bar_coupler_point_to_a_reachable_target() {
    let (model, v) = fixture("four-bar-crank-rocker");
    let m = CompiledModel::compile(&model).unwrap();
    let q0 = expected_q(&v, 0, 12); // crank at 60°
    let q1 = expected_q(&v, 0, 16); // crank at 80°: the target pose
    let p = [0.06, 0.02]; // a point on the coupler, off its axis
    let target = world_point(q1[3], q1[4], q1[5], p);
    let r = drag_solve(
        &m,
        &q0,
        &DragTarget {
            body: "coupler".into(),
            point: p,
            target,
        },
        &SolveOptions::default(),
    )
    .unwrap();
    assert!(r.reached, "{}", r.status.message);
    assert!(r.settled);
    assert!(r.status.converged);
    assert!(r.distance <= 1e-9 * m.characteristic_length());
    // The joints still hold (drivers released: check joint rows only).
    let res = eval_residual(&m, &r.q, &r.inputs);
    assert!(max_abs(&res) < 1e-10, "{res:?}");
    // On the same branch, a coupler point fixes the pose: it is the 80° pose, and the driver
    // coordinate reported for the UI is the crank angle.
    for (a, b) in r.q.iter().zip(&q1) {
        assert!((a - b).abs() < 1e-7, "{:?} vs {q1:?}", r.q);
    }
    assert!((r.inputs[0] - 80f64.to_radians()).abs() < 1e-7);
    assert!(r.status.message.starts_with("Moved to the target"));
}

#[test]
fn drag_to_an_unreachable_target_gets_as_close_as_possible_without_breaking_joints() {
    let (model, v) = fixture("four-bar-crank-rocker");
    let m = CompiledModel::compile(&model).unwrap();
    let q0 = expected_q(&v, 0, 12);
    // The crank tip can only move on its 40 mm circle: drag it toward a point 0.5 m away along +x.
    let r = drag_solve(
        &m,
        &q0,
        &DragTarget {
            body: "crank".into(),
            point: [0.04, 0.0],
            target: [0.5, 0.0],
        },
        &SolveOptions::default(),
    )
    .unwrap();
    assert!(!r.reached);
    assert!(r.status.converged, "joints must hold: {}", r.status.message);
    // The first call hits the frame's work cap: still on its way, not yet known to be out of reach.
    assert!(!r.settled);
    assert!(r.status.message.contains("Moving towards"), "{}", r.status.message);
    assert!(max_abs(&eval_residual(&m, &r.q, &r.inputs)) < 1e-10);
    // Closest point of the circle to (0.5, 0) is (0.04, 0): 0.46 m away, crank angle 0. One
    // call is capped per frame; repeated calls with the same target settle there, to within
    // the stationarity tolerance (relative 1e-6 of 0.46 m along a 40 mm crank).
    let target = DragTarget {
        body: "crank".into(),
        point: [0.04, 0.0],
        target: [0.5, 0.0],
    };
    let mut r = r;
    for _ in 0..20 {
        if r.settled {
            break;
        }
        r = drag_solve(&m, &r.q, &target, &SolveOptions::default()).unwrap();
    }
    assert!(r.settled && !r.reached);
    assert!(r.status.message.contains("out of reach"), "{}", r.status.message);
    assert!((r.distance - 0.46).abs() < 1e-9, "{}", r.distance);
    let tol = 2.0 * SolveOptions::default().drag_stationary_tol * 0.46 / 0.04;
    assert!(
        r.inputs[0].sin().abs() < tol && r.inputs[0].cos() > 0.0,
        "{}",
        r.inputs[0]
    );
    assert!(max_abs(&eval_residual(&m, &r.q, &r.inputs)) < 1e-10);
}

#[test]
fn drag_slider_projects_the_target_onto_its_guide() {
    let (model, v) = fixture("free-body-sweep-clearance");
    let m = CompiledModel::compile(&model).unwrap();
    let q0 = expected_q(&v, 0, 0);
    let r = drag_solve(
        &m,
        &q0,
        &DragTarget {
            body: "puck".into(),
            point: [0.0, 0.0],
            target: [0.01, 0.09],
        },
        &SolveOptions::default(),
    )
    .unwrap();
    assert!(!r.reached);
    // The guide is y = 0.03: the closest reachable point is (0.01, 0.03), 60 mm from the target.
    assert!(
        (r.q[0] - 0.01).abs() < 1e-8 && (r.q[1] - 0.03).abs() < 1e-10 && r.q[2].abs() < 1e-10,
        "{:?}",
        r.q
    );
    assert!((r.distance - 0.06).abs() < 1e-8);
    assert!((r.inputs[0] - 0.07).abs() < 1e-8, "{:?}", r.inputs);
}

#[test]
fn drag_moves_only_what_it_must() {
    // Two unconnected free bodies: dragging one leaves the other exactly where it was.
    let model = SolverModel {
        ground: GroundDef {
            id: "g".into(),
            pose: Pose2::default(),
            geometry: vec![],
        },
        bodies: vec![
            BodyDef {
                id: "a".into(),
                pose: Pose2 {
                    x: 0.0,
                    y: 0.0,
                    theta: 0.3,
                },
                geometry: vec![],
            },
            BodyDef {
                id: "b".into(),
                pose: Pose2 {
                    x: 0.2,
                    y: 0.1,
                    theta: -0.7,
                },
                geometry: vec![],
            },
        ],
        joints: vec![],
        drivers: vec![],
        characteristic_length: Some(0.1),
    };
    let m = CompiledModel::compile(&model).unwrap();
    let q0 = m.initial_q().to_vec();
    let r = drag_solve(
        &m,
        &q0,
        &DragTarget {
            body: "a".into(),
            point: [0.0, 0.0],
            target: [0.05, -0.02],
        },
        &SolveOptions::default(),
    )
    .unwrap();
    assert!(r.reached);
    assert_eq!(&r.q[3..], &q0[3..]);
    assert!((r.q[0] - 0.05).abs() < 1e-12 && (r.q[1] + 0.02).abs() < 1e-12);
    assert!(
        (r.q[2] - 0.3).abs() < 1e-9,
        "grabbing the origin should not spin the body: {}",
        r.q[2]
    );
}

#[test]
fn drag_rejects_ground_and_unknown_bodies() {
    let (model, v) = fixture("four-bar-crank-rocker");
    let m = CompiledModel::compile(&model).unwrap();
    let q0 = expected_q(&v, 0, 12);
    let o = SolveOptions::default();
    let t = |b: &str| DragTarget {
        body: b.into(),
        point: [0.0, 0.0],
        target: [0.0, 0.0],
    };
    assert!(matches!(
        drag_solve(&m, &q0, &t("ground"), &o),
        Err(SolverError::InvalidModel(_))
    ));
    assert!(matches!(
        drag_solve(&m, &q0, &t("nope"), &o),
        Err(SolverError::InvalidModel(_))
    ));
    assert!(matches!(
        drag_solve(&m, &q0[..5], &t("crank"), &o),
        Err(SolverError::WrongLength { .. })
    ));
}

fn two_bodies(ga: Vec<Geom>, gb: Vec<Geom>, pb: Pose2) -> CompiledModel {
    CompiledModel::compile(&SolverModel {
        ground: GroundDef {
            id: "g".into(),
            pose: Pose2::default(),
            geometry: ga,
        },
        bodies: vec![BodyDef {
            id: "b".into(),
            pose: pb,
            geometry: gb,
        }],
        joints: vec![],
        drivers: vec![],
        characteristic_length: Some(0.1),
    })
    .unwrap()
}

#[test]
fn clearance_circles_segments_arcs_and_overlap() {
    let circle = |r: f64| Geom::Circle {
        center: [0.0, 0.0],
        radius: r,
    };
    // Two circles 100 mm apart, radii 20 and 30 mm: 50 mm gap (inscribed polygons: ≤ +2 tol).
    let m = two_bodies(vec![circle(0.02)], vec![circle(0.03)], Pose2::default());
    let r = clearance(&m, &[0.1, 0.0, 0.4], "g", "b").unwrap().unwrap();
    assert!(
        r.distance >= 0.05 - 1e-12 && r.distance <= 0.05 + 2.0 * r.tolerance,
        "{}",
        r.distance
    );
    assert!(!r.overlap);
    assert!(r.a[0] > 0.0 && r.b[0] < 0.1);
    // Overlapping circles report overlap, distance 0.
    let r = clearance(&m, &[0.04, 0.0, 0.0], "g", "b").unwrap().unwrap();
    assert!(r.overlap && r.distance == 0.0);
    // A body point (polyline of one point) to an arc's centreline: an upper-half arc of radius 50 mm.
    let arc = Geom::Arc {
        center: [0.0, 0.0],
        radius: 0.05,
        start: 0.0,
        sweep: std::f64::consts::PI,
    };
    let dot = Geom::Polyline {
        points: vec![[0.0, 0.0]],
        closed: false,
    };
    let m = two_bodies(vec![arc], vec![dot], Pose2::default());
    let r = clearance(&m, &[0.0, 0.08, 0.0], "g", "b").unwrap().unwrap();
    assert!((r.distance - 0.03).abs() <= r.tolerance, "{}", r.distance);
    // Below the arc's opening the nearest points are its ends, (±0.05, 0).
    let r = clearance(&m, &[0.0, -0.05, 0.0], "g", "b").unwrap().unwrap();
    assert!((r.distance - 0.05_f64.hypot(0.05)).abs() < 1e-12, "{}", r.distance);
    // A rotated segment: body frame rotated 90°, segment along local x from 0 to 0.04, at x = 0.1.
    let seg = Geom::Segment {
        a: [0.0, 0.0],
        b: [0.04, 0.0],
    };
    let m = two_bodies(
        vec![Geom::Segment {
            a: [0.0, -1.0],
            b: [0.0, 1.0],
        }],
        vec![seg],
        Pose2::default(),
    );
    let r = clearance(&m, &[0.1, 0.0, std::f64::consts::FRAC_PI_2], "g", "b")
        .unwrap()
        .unwrap();
    assert!((r.distance - 0.1).abs() < 1e-12);
}

#[test]
fn clearance_without_geometry_is_none_and_unknown_body_is_an_error() {
    let m = two_bodies(
        vec![],
        vec![Geom::Circle {
            center: [0.0, 0.0],
            radius: 0.01,
        }],
        Pose2::default(),
    );
    assert!(clearance(&m, &[0.0; 3], "g", "b").unwrap().is_none());
    assert!(clearance(&m, &[0.0; 3], "g", "x").is_err());
}

#[test]
fn single_solve_reports_limit_violations() {
    let (model, v) = fixture("slider-crank-offset");
    let m = CompiledModel::compile(&model).unwrap();
    let start: Vec<f64> = serde_json::from_value(v["cases"][0]["start"].clone()).unwrap();
    let r = solve_pose(&m, &[0.0], &start, &SolveOptions::default()).unwrap();
    assert!(r.status.converged, "{}", r.status.message);
    assert_eq!(r.status.limit_violations.len(), 1);
    assert_eq!(r.status.limit_violations[0].joint_id, "j-slider-guide");
    assert_eq!(r.status.limit_violations[0].limit, "max");
    assert!(r.status.message.contains("Limit exceeded"), "{}", r.status.message);
    let r = solve_pose(&m, &[std::f64::consts::PI], &r.q, &SolveOptions::default()).unwrap();
    assert!(r.status.limit_violations.is_empty(), "{}", r.status.message);
}

#[test]
fn velocities_at_a_singular_pose_say_so() {
    let (model, v) = fixture("four-bar-change-point");
    let m = CompiledModel::compile(&model).unwrap();
    let q: Vec<f64> = serde_json::from_value(v["checks"]["singularPose"].clone()).unwrap();
    let r = velocities(&m, &q, &[1.0], &SolveOptions::default()).unwrap();
    assert!(r.status.singularity_warning, "{}", r.status.message);
    assert!(r.status.rank < m.n_coords());
}

#[test]
fn prismatic_limits_are_checked_not_solved() {
    // A slider pushed past its limit still solves exactly; the limit is reported.
    let model = SolverModel {
        ground: GroundDef {
            id: "g".into(),
            pose: Pose2::default(),
            geometry: vec![],
        },
        bodies: vec![BodyDef {
            id: "s".into(),
            pose: Pose2::default(),
            geometry: vec![],
        }],
        joints: vec![
            JointDef::Prismatic(PrismaticDef {
                id: "p".into(),
                body_a: "g".into(),
                body_b: "s".into(),
                point_a: [0.0, 0.0],
                point_b: [0.0, 0.0],
                axis_angle: 0.0,
                relative_angle: 0.0,
                limits: Some(kinematics_core::RangeLimit {
                    min: Some(-0.01),
                    max: Some(0.02),
                }),
            }),
            JointDef::Revolute(RevoluteDef {
                id: "unused".into(),
                body_a: "g".into(),
                body_b: "s".into(),
                point_a: [0.5, 0.0],
                point_b: [0.5, 0.0],
                limits: None,
            }),
        ],
        drivers: vec![],
        characteristic_length: Some(0.1),
    };
    // The revolute at x = 0.5 pins the slider at displacement 0: within limits.
    let m = CompiledModel::compile(&model).unwrap();
    let r = solve_pose(&m, &[], &[0.03, 0.001, 0.0], &SolveOptions::default()).unwrap();
    assert!(
        r.status.converged && r.status.limit_violations.is_empty(),
        "{}",
        r.status.message
    );
    assert!(r.q[0].abs() < 1e-12);
}

// ---------------------------------------------------------------- path joint (ADR-013)

fn path_model(orientation: &str, segments: Value, closed: bool) -> SolverModel {
    serde_json::from_value(serde_json::json!({
        "ground": {"id": "g", "pose": {"x": 0.0, "y": 0.0, "theta": 0.0}},
        "bodies": [{"id": "p", "pose": {"x": 0.031, "y": 0.004, "theta": 0.2}}],
        "joints": [{"kind": "pinOnPath", "id": "j", "bodyA": "g", "bodyB": "p", "pin": [0.0, 0.0],
                    "path": {"segments": segments, "closed": closed},
                    "orientation": orientation, "relativeAngle": 0.0}],
        "drivers": []
    }))
    .unwrap()
}

fn corner() -> Value {
    serde_json::json!([
        {"kind": "line", "a": [0.0, 0.0], "b": [0.05, 0.0]},
        {"kind": "line", "a": [0.05, 0.0], "b": [0.05, 0.04]}
    ])
}

#[test]
fn path_start_is_the_pin_projected_onto_the_path() {
    let m = CompiledModel::compile(&path_model("fixed", corner(), false)).unwrap();
    // Authored pin at (0.031, 0.004): closest path point is (0.031, 0) at s = 31 mm.
    assert_eq!(m.n_coords(), 4);
    assert!((m.initial_q()[3] - 0.031).abs() < 1e-15);
    let r = solve_pose(&m, &[], m.initial_q(), &SolveOptions::default()).unwrap();
    assert!(r.status.converged, "{}", r.status.message);
    assert!(r.q[1].abs() < 1e-12 && (r.q[2] - 0.0).abs() < 1e-12, "{:?}", r.q);
}

#[test]
fn tangent_orientation_refuses_a_sharp_corner_but_fixed_allows_it() {
    let e = CompiledModel::compile(&path_model("tangent", corner(), false)).unwrap_err();
    assert!(
        matches!(&e, SolverError::InvalidModel(m) if m.contains("sharp corner (90°)")),
        "{e}"
    );
    assert!(CompiledModel::compile(&path_model("fixed", corner(), false)).is_ok());
}

#[test]
fn path_segments_must_join() {
    let gap = serde_json::json!([
        {"kind": "line", "a": [0.0, 0.0], "b": [0.05, 0.0]},
        {"kind": "line", "a": [0.0502, 0.0], "b": [0.07, 0.0]}
    ]);
    let e = CompiledModel::compile(&path_model("fixed", gap, false)).unwrap_err();
    assert!(
        matches!(&e, SolverError::InvalidModel(m) if m.contains("does not start where")),
        "{e}"
    );
}

#[test]
fn drag_along_a_path_follows_it_round_a_corner() {
    let m = CompiledModel::compile(&path_model("fixed", corner(), false)).unwrap();
    let mut q = solve_pose(&m, &[], m.initial_q(), &SolveOptions::default()).unwrap().q;
    let target = DragTarget {
        body: "p".into(),
        point: [0.0, 0.0],
        target: [0.06, 0.03],
    };
    let mut r = drag_solve(&m, &q, &target, &SolveOptions::default()).unwrap();
    for _ in 0..20 {
        if r.settled {
            break;
        }
        q = r.q.clone();
        r = drag_solve(&m, &q, &target, &SolveOptions::default()).unwrap();
    }
    // Closest reachable point: (0.05, 0.03) on the upright, s = 80 mm, angle unchanged.
    assert!(r.status.converged);
    assert!(
        (r.q[0] - 0.05).abs() < 1e-8 && (r.q[1] - 0.03).abs() < 1e-8 && r.q[2].abs() < 1e-10,
        "{:?}",
        r.q
    );
    assert!((r.q[3] - 0.08).abs() < 1e-8);
    assert!(max_abs(&eval_residual(&m, &r.q, &[])) < 1e-12);
}

#[test]
fn sampling_drives_through_a_path_corner_with_fixed_orientation() {
    use kinematics_core::{SAMPLE_VALID, SampleSpec, sample};
    let mut model = path_model("fixed", corner(), false);
    model.drivers = vec![
        serde_json::from_value(serde_json::json!(
            {"id": "d", "jointId": "j", "coordinate": "displacement"}
        ))
        .unwrap(),
    ];
    let m = CompiledModel::compile(&model).unwrap();
    // 0 → 90 mm in 37 samples: along the 50 mm base, round the corner, up the 40 mm upright.
    let inputs: Vec<f64> = (0..37).map(|k| 0.09 * k as f64 / 36.0).collect();
    let spec = SampleSpec {
        inputs: inputs.clone(),
        ..Default::default()
    };
    let r = sample(&m, &spec, m.initial_q(), &SolveOptions::default()).unwrap();
    assert_eq!(r.stopped_at, None, "{}", r.status.message);
    for (k, &s) in inputs.iter().enumerate() {
        assert_eq!(r.codes[k], SAMPLE_VALID, "sample {k}");
        let (x, y) = if s <= 0.05 { (s, 0.0) } else { (0.05, s - 0.05) };
        let q = &r.q[4 * k..4 * k + 4];
        assert!(
            (q[0] - x).abs() < 1e-10 && (q[1] - y).abs() < 1e-10 && q[2].abs() < 1e-12 && (q[3] - s).abs() < 1e-12,
            "sample {k}: {q:?}"
        );
    }
}

/// ADR-014: rack and pinion. Driving the pinion by Δθ moves the rack r·Δθ along the rack's line;
/// a joint row with the pinion off the ground, or the rack not sliding on it, is refused.
#[test]
fn rack_and_pinion_moves_the_rack_r_times_the_turn() {
    use kinematics_core::{DriverCoordinate, DriverDef, PrismaticDef, RackPinionDef};
    let r = 0.02;
    let ang = 0.3f64; // rack line direction
    let model = |slides: bool| SolverModel {
        ground: GroundDef {
            id: "g".into(),
            pose: Pose2::default(),
            geometry: vec![],
        },
        bodies: vec![
            BodyDef {
                id: "p".into(),
                pose: Pose2::default(),
                geometry: vec![],
            },
            BodyDef {
                id: "r".into(),
                pose: Pose2 {
                    x: 0.005,
                    y: -0.02,
                    theta: 0.0,
                },
                geometry: vec![],
            },
        ],
        joints: [
            vec![JointDef::Revolute(RevoluteDef {
                id: "axle".into(),
                body_a: "g".into(),
                body_b: "p".into(),
                point_a: [0.0, 0.0],
                point_b: [0.0, 0.0],
                limits: None,
            })],
            if slides {
                vec![JointDef::Prismatic(PrismaticDef {
                    id: "guide".into(),
                    body_a: "g".into(),
                    body_b: "r".into(),
                    point_a: [0.005, -0.02],
                    point_b: [0.0, 0.0],
                    axis_angle: ang,
                    relative_angle: 0.0,
                    limits: None,
                })]
            } else {
                vec![]
            },
            vec![JointDef::RackPinion(RackPinionDef {
                id: "mesh".into(),
                body_a: "p".into(),
                body_b: "r".into(),
                radius: r,
                axis_angle: ang,
                theta_a0: 0.0,
                origin_b0: [0.005, -0.02],
            })],
        ]
        .concat(),
        drivers: vec![DriverDef {
            id: "d".into(),
            joint_id: "axle".into(),
            coordinate: DriverCoordinate::Angle,
        }],
        characteristic_length: Some(0.05),
    };
    assert!(CompiledModel::compile(&model(false)).is_err());
    let m = CompiledModel::compile(&model(true)).unwrap();
    let mut q = vec![0.0, 0.0, 0.0, 0.005, -0.02, 0.0];
    for k in 1..=20 {
        let t = -1.0 + 0.1 * k as f64;
        let s = solve_pose(&m, &[t], &q, &SolveOptions::default()).unwrap();
        assert!(s.status.converged, "{:?}", s.status.message);
        q = s.q.clone();
        let along = (q[3] - 0.005) * ang.cos() + (q[4] + 0.02) * ang.sin();
        assert!(
            (along - r * t).abs() < 1e-9,
            "t {t}: rack moved {along}, expected {}",
            r * t
        );
        assert!(q[5].abs() < 1e-12, "the rack does not turn");
    }
}

/// Compound gears (planes, ADR-016): a gear welded on another gear's shaft turns on that gear's
/// axle, without a ground pin of its own. A→B (2:1), C welded to B, C→D (2:1): D turns 4× A.
#[test]
fn compound_gear_on_a_welded_shaft() {
    use kinematics_core::{DriverCoordinate, DriverDef, FixedDef, GearDef, GearMesh};
    let body = |id: &str, x: f64| BodyDef {
        id: id.into(),
        pose: Pose2 { x, y: 0.0, theta: 0.0 },
        geometry: vec![],
    };
    let axle = |id: &str, b: &str, x: f64| {
        JointDef::Revolute(RevoluteDef {
            id: id.into(),
            body_a: "g".into(),
            body_b: b.into(),
            point_a: [x, 0.0],
            point_b: [0.0, 0.0],
            limits: None,
        })
    };
    let gear = |id: &str, a: &str, b: &str, ra: f64, rb: f64| {
        JointDef::Gear(GearDef {
            id: id.into(),
            body_a: a.into(),
            body_b: b.into(),
            radius_a: ra,
            radius_b: rb,
            mesh: GearMesh::External,
            theta_a0: 0.0,
            theta_b0: 0.0,
        })
    };
    let model = |welded: bool| SolverModel {
        ground: GroundDef {
            id: "g".into(),
            pose: Pose2::default(),
            geometry: vec![],
        },
        bodies: vec![body("a", 0.0), body("b", 0.06), body("c", 0.06), body("d", 0.12)],
        joints: [
            vec![axle("ax-a", "a", 0.0), axle("ax-b", "b", 0.06), axle("ax-d", "d", 0.12)],
            if welded {
                vec![JointDef::Fixed(FixedDef {
                    id: "shaft".into(),
                    body_a: "b".into(),
                    body_b: "c".into(),
                    point_a: [0.0, 0.0],
                    point_b: [0.0, 0.0],
                    relative_angle: 0.0,
                })]
            } else {
                vec![]
            },
            vec![gear("ab", "a", "b", 0.04, 0.02), gear("cd", "c", "d", 0.04, 0.02)],
        ]
        .concat(),
        drivers: vec![DriverDef {
            id: "drive".into(),
            joint_id: "ax-a".into(),
            coordinate: DriverCoordinate::Angle,
        }],
        characteristic_length: Some(0.05),
    };
    // Without the weld, C has no axle: refused.
    assert!(CompiledModel::compile(&model(false)).is_err());
    let m = CompiledModel::compile(&model(true)).unwrap();
    let mut q = vec![0.0, 0.0, 0.0, 0.06, 0.0, 0.0, 0.06, 0.0, 0.0, 0.12, 0.0, 0.0];
    for k in 1..=10 {
        let t = 0.05 * k as f64;
        let s = solve_pose(&m, &[t], &q, &SolveOptions::default()).unwrap();
        assert!(s.status.converged, "{:?}", s.status.message);
        q = s.q.clone();
        assert!((q[11] - 4.0 * t).abs() < 1e-9, "D turned {} for A {t}", q[11]);
        assert!((q[8] - q[5]).abs() < 1e-12, "C turns with B");
    }
}
