//! Rope joint: analytic derivatives against finite differences (ADR-004) and the classic
//! results: a 2:1 block and tackle moves its block half as far as the free end, and a drum
//! winding the rope moves it by r·Δθ/2.

use std::f64::consts::PI;

use kinematics_core::constraints::{eval_gamma, eval_jacobian, eval_residual, world_point};
use kinematics_core::{
    BodyDef, CompiledModel, DriverCoordinate, DriverDef, DrumRef, GroundDef, JointDef, Pose2, PrismaticDef,
    RevoluteDef, RopeDef, RopeElementDef, RopeSide, SolveOptions, SolverModel, dof, solve_pose, velocities,
};
use proptest::prelude::*;

fn body(id: &str, x: f64, y: f64) -> BodyDef {
    BodyDef {
        id: id.into(),
        pose: Pose2 { x, y, theta: 0.0 },
        geometry: vec![],
    }
}

fn stop(body: &str, c: [f64; 2], r: f64, side: RopeSide, drum: Option<DrumRef>) -> RopeElementDef {
    RopeElementDef {
        body: body.into(),
        center: c,
        radius: r,
        side,
        drum,
    }
}

fn ground(pose: Pose2) -> GroundDef {
    GroundDef {
        id: "g".into(),
        pose,
        geometry: vec![],
    }
}

/// Drums at both ends, a pulley off its body's origin, a ground pulley and an eyelet.
/// Not assembled: only residuals and derivatives are tested on it.
fn route(g: Pose2) -> SolverModel {
    let drum = |phi0: f64| Some(DrumRef { theta0: 0.0, phi0 });
    SolverModel {
        ground: ground(g),
        bodies: ["da", "b1", "b2", "db"]
            .iter()
            .enumerate()
            .map(|(i, id)| {
                let q = to_world(g, &authored());
                BodyDef {
                    id: (*id).into(),
                    pose: Pose2 {
                        x: q[3 * i],
                        y: q[3 * i + 1],
                        theta: q[3 * i + 2],
                    },
                    geometry: vec![],
                }
            })
            .collect(),
        joints: vec![JointDef::Rope(RopeDef {
            id: "rope".into(),
            elements: vec![
                stop("da", [0.005, 0.0], 0.01, RopeSide::Ccw, drum(0.4)),
                stop("b1", [0.01, 0.0], 0.015, RopeSide::Cw, None),
                stop("g", [0.2, 0.0], 0.02, RopeSide::Ccw, None),
                stop("b2", [0.0, 0.0], 0.0, RopeSide::Ccw, None),
                stop("db", [0.0, 0.003], 0.012, RopeSide::Cw, drum(-0.3)),
            ],
            length: 0.5,
        })],
        drivers: vec![],
        characteristic_length: Some(0.1),
    }
}

const N: usize = 12;

fn authored() -> Vec<f64> {
    vec![0.0, 0.0, 0.0, 0.1, 0.05, 0.0, 0.3, 0.06, 0.0, 0.4, 0.0, 0.0]
}

/// Body poses given in the ground's frame, in the world.
fn to_world(g: Pose2, q: &[f64]) -> Vec<f64> {
    let mut out = q.to_vec();
    for i in 0..q.len() / 3 {
        let w = world_point(g.x, g.y, g.theta, [q[3 * i], q[3 * i + 1]]);
        out[3 * i] = w[0];
        out[3 * i + 1] = w[1];
        out[3 * i + 2] = q[3 * i + 2] + g.theta;
    }
    out
}

fn near_authored() -> impl Strategy<Value = Vec<f64>> {
    prop::collection::vec(-0.01f64..0.01, N).prop_map(|d| {
        let mut q = authored();
        for i in 0..4 {
            q[3 * i] += d[3 * i];
            q[3 * i + 1] += d[3 * i + 1];
            q[3 * i + 2] += 300.0 * d[3 * i + 2]; // ±3 rad
        }
        q
    })
}

fn fd_jacobian(m: &CompiledModel, q: &[f64], h: f64) -> Vec<f64> {
    let rows = m.n_rows();
    let mut out = vec![0.0; rows * N];
    for c in 0..N {
        let (mut qp, mut qm) = (q.to_vec(), q.to_vec());
        qp[c] += h;
        qm[c] -= h;
        let (rp, rm) = (eval_residual(m, &qp, &[]), eval_residual(m, &qm, &[]));
        for r in 0..rows {
            out[r * N + c] = (rp[r] - rm[r]) / (2.0 * h);
        }
    }
    out
}

fn mat_vec(j: &[f64], v: &[f64]) -> f64 {
    (0..N).map(|c| j[c] * v[c]).sum()
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(300))]

    #[test]
    fn jacobian_matches_finite_differences(q in near_authored(), gx in -0.2f64..0.2, gt in -3.0f64..3.0) {
        let g = Pose2 { x: gx, y: -gx, theta: gt };
        let m = CompiledModel::compile(&route(g)).unwrap();
        let q = to_world(g, &q);
        let ja = eval_jacobian(&m, &q);
        let jf = fd_jacobian(&m, &q, 1e-7);
        for (a, f) in ja.iter().zip(&jf) {
            prop_assert!((a - f).abs() <= 1e-6 * (1.0 + a.abs()), "analytic {a} vs fd {f}");
        }
    }

    /// γ = d/dε [J(q + ε q') q'] at ε = 0.
    #[test]
    fn gamma_matches_finite_differences(q in near_authored(), qd in prop::collection::vec(-2.0f64..2.0, N)) {
        let g = Pose2 { x: 0.01, y: 0.02, theta: 0.3 };
        let m = CompiledModel::compile(&route(g)).unwrap();
        let q = to_world(g, &q);
        let h = 1e-6;
        let qp: Vec<f64> = q.iter().zip(&qd).map(|(a, b)| a + h * b).collect();
        let qm: Vec<f64> = q.iter().zip(&qd).map(|(a, b)| a - h * b).collect();
        let f = (mat_vec(&eval_jacobian(&m, &qp), &qd) - mat_vec(&eval_jacobian(&m, &qm), &qd)) / (2.0 * h);
        let g = eval_gamma(&m, &q, &qd)[0];
        prop_assert!((g - f).abs() <= 1e-5 * (1.0 + g.abs()), "analytic {g} vs fd {f}");
    }

    /// Moving the whole scene (ground included) rigidly leaves the rope's length unchanged.
    #[test]
    fn length_invariant_under_rigid_motion(q in near_authored(), tx in -1.0f64..1.0, ty in -1.0f64..1.0, rt in -3.0f64..3.0) {
        let g0 = Pose2 { x: 0.0, y: 0.0, theta: 0.0 };
        let m0 = CompiledModel::compile(&route(g0)).unwrap();
        let m1 = CompiledModel::compile(&route(Pose2 { x: tx, y: ty, theta: rt })).unwrap();
        let q1 = to_world(Pose2 { x: tx, y: ty, theta: rt }, &q);
        let (r0, r1) = (eval_residual(&m0, &q, &[]), eval_residual(&m1, &q1, &[]));
        prop_assert!((r0[0] - r1[0]).abs() < 1e-12, "{} vs {}", r0[0], r1[0]);
    }
}

fn slide(id: &str, b: &str, x: f64) -> JointDef {
    JointDef::Prismatic(PrismaticDef {
        id: id.into(),
        body_a: "g".into(),
        body_b: b.into(),
        point_a: [x, 0.0],
        point_b: [0.0, 0.0],
        axis_angle: PI / 2.0,
        relative_angle: 0.0,
        limits: None,
    })
}

/// Rope from a ceiling anchor down under the moving block, up over the ceiling pulley, down to
/// `end` (the hand, or a drum). The block slides on a vertical guide.
fn tackle(end: RopeElementDef, extra: Vec<BodyDef>, joints: Vec<JointDef>, driven: &str, length: f64) -> SolverModel {
    SolverModel {
        ground: ground(Pose2::default()),
        bodies: [vec![body("blk", 0.01, 0.04)], extra].concat(),
        joints: [
            vec![
                slide("guide", "blk", 0.01),
                JointDef::Rope(RopeDef {
                    id: "rope".into(),
                    elements: vec![
                        stop("g", [0.0, 0.10], 0.0, RopeSide::Ccw, None),
                        stop("blk", [0.0, 0.0], 0.01, RopeSide::Ccw, None),
                        stop("g", [0.03, 0.10], 0.01, RopeSide::Cw, None),
                        end,
                    ],
                    length,
                }),
            ],
            joints,
        ]
        .concat(),
        drivers: vec![DriverDef {
            id: "pull".into(),
            joint_id: driven.into(),
            coordinate: if driven == "axle" {
                DriverCoordinate::Angle
            } else {
                DriverCoordinate::Displacement
            },
        }],
        characteristic_length: Some(0.1),
    }
}

#[test]
fn block_and_tackle_moves_the_block_half_as_far() {
    // Straight runs 0.06 + 0.06 + 0.10 and two half wraps of radius 0.01.
    let length = 0.22 + 0.02 * PI;
    let model = tackle(
        stop("hand", [0.0, 0.0], 0.0, RopeSide::Ccw, None),
        vec![body("hand", 0.04, 0.0)],
        vec![slide("hand-slide", "hand", 0.04)],
        "hand-slide",
        length,
    );
    let m = CompiledModel::compile(&model).unwrap();
    let mut q = vec![0.01, 0.04, 0.0, 0.04, 0.0, 0.0];
    assert!(eval_residual(&m, &q, &[0.0])[2].abs() < 1e-12, "authored length");
    let report = dof(&m, &q, &SolveOptions::default()).unwrap();
    assert_eq!(report.numerical_mobility, 1, "{report:?}");
    for k in 1..=10 {
        let pulled = -0.002 * k as f64; // the hand goes down
        let s = solve_pose(&m, &[pulled], &q, &SolveOptions::default()).unwrap();
        assert!(s.status.converged, "{}", s.status.message);
        q = s.q.clone();
        assert!(
            (q[1] - (0.04 - pulled / 2.0)).abs() < 1e-10,
            "block at {} for pull {pulled}",
            q[1]
        );
        // Velocity ratio 2:1, opposite ways.
        let v = velocities(&m, &q, &[1.0], &SolveOptions::default()).unwrap();
        assert!((v.rates[1] + 0.5).abs() < 1e-9, "block speed {}", v.rates[1]);
    }
}

#[test]
fn a_drum_winding_the_rope_lifts_the_block() {
    let r = 0.01;
    // The rope runs down from the ceiling pulley's right side (x = 0.04) to the drum's left side.
    let length = 0.06 + 0.06 + 0.10 + 0.02 * PI;
    let model = tackle(
        stop(
            "drum",
            [0.0, 0.0],
            r,
            RopeSide::Ccw,
            Some(DrumRef {
                theta0: 0.0,
                phi0: -PI / 2.0,
            }),
        ),
        vec![body("drum", 0.05, 0.0)],
        vec![JointDef::Revolute(RevoluteDef {
            id: "axle".into(),
            body_a: "g".into(),
            body_b: "drum".into(),
            point_a: [0.05, 0.0],
            point_b: [0.0, 0.0],
            limits: None,
        })],
        "axle",
        length,
    );
    let m = CompiledModel::compile(&model).unwrap();
    let mut q = vec![0.01, 0.04, 0.0, 0.05, 0.0, 0.0];
    assert!(eval_residual(&m, &q, &[0.0])[1].abs() < 1e-12, "authored length");
    for k in 1..=12 {
        let turn = 0.5 * k as f64; // three turns in all, counter-clockwise: winds rope in
        let s = solve_pose(&m, &[turn], &q, &SolveOptions::default()).unwrap();
        assert!(s.status.converged, "{}", s.status.message);
        q = s.q.clone();
        assert!(
            (q[1] - (0.04 + r * turn / 2.0)).abs() < 1e-10,
            "block at {} for turn {turn}",
            q[1]
        );
    }
}

#[test]
fn ropes_are_checked_when_compiled() {
    let bad = |elements: Vec<RopeElementDef>, length: f64| {
        let mut m = route(Pose2::default());
        m.joints = vec![JointDef::Rope(RopeDef {
            id: "rope".into(),
            elements,
            length,
        })];
        CompiledModel::compile(&m).unwrap_err().to_string()
    };
    let a = stop("g", [0.0, 0.0], 0.0, RopeSide::Ccw, None);
    let b = stop("g", [0.1, 0.0], 0.0, RopeSide::Ccw, None);
    assert!(bad(vec![a.clone()], 0.1).contains("two stops"));
    assert!(bad(vec![a.clone(), b.clone()], 0.0).contains("positive"));
    let overlap = stop("g", [0.005, 0.0], 0.02, RopeSide::Cw, None);
    assert!(bad(vec![a.clone(), overlap, b.clone()], 0.1).contains("too close"));
    let mid_drum = stop(
        "g",
        [0.05, 0.05],
        0.01,
        RopeSide::Ccw,
        Some(DrumRef { theta0: 0.0, phi0: 0.0 }),
    );
    assert!(bad(vec![a.clone(), mid_drum, b.clone()], 0.1).contains("only an end"));
    // Both ends on ground is fine (a rope over pulleys between two fixed anchors).
    let mut m = route(Pose2::default());
    m.joints = vec![JointDef::Rope(RopeDef {
        id: "rope".into(),
        elements: vec![a, b],
        length: 0.1,
    })];
    assert!(CompiledModel::compile(&m).is_ok());
}
