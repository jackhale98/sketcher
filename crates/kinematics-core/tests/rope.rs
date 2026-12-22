//! Rope joint: analytic derivatives against finite differences (ADR-004) and the classic
//! results: a 2:1 block and tackle moves its block half as far as the free end, and a drum
//! winding the rope moves it by r·Δθ/2.

use std::f64::consts::PI;

use kinematics_core::constraints::{eval_gamma, eval_jacobian, eval_residual, world_point};
use kinematics_core::{
    BodyDef, CompiledModel, DragTarget, DriverCoordinate, DriverDef, DrumRef, GroundDef, JointDef, Pose2, PrismaticDef,
    RevoluteDef, RopeDef, RopeElementDef, RopeSide, SAMPLE_UNSOLVED, SAMPLE_VALID, SampleSpec, SolveOptions,
    SolverModel, dof, drag_solve, sample, solve_pose, velocities,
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

/// An arm on a ground pin with a slider along it; the rope runs from a fixed drum of radius `r`
/// at the pin to the slider, so turning the arm winds rope on and draws the slider in.
const REACH: f64 = 0.2;

fn winder(r: f64) -> SolverModel {
    let ell = (REACH * REACH - r * r).sqrt();
    SolverModel {
        ground: ground(Pose2::default()),
        bodies: vec![body("arm", 0.0, 0.0), body("s", REACH, 0.0)],
        joints: vec![
            JointDef::Revolute(RevoluteDef {
                id: "axle".into(),
                body_a: "g".into(),
                body_b: "arm".into(),
                point_a: [0.0, 0.0],
                point_b: [0.0, 0.0],
                limits: None,
            }),
            JointDef::Prismatic(PrismaticDef {
                id: "along".into(),
                body_a: "arm".into(),
                body_b: "s".into(),
                point_a: [0.0, 0.0],
                point_b: [0.0, 0.0],
                axis_angle: 0.0,
                relative_angle: 0.0,
                limits: None,
            }),
            JointDef::Rope(RopeDef {
                id: "rope".into(),
                elements: vec![
                    stop(
                        "g",
                        [0.0, 0.0],
                        r,
                        RopeSide::Ccw,
                        Some(DrumRef {
                            theta0: 0.0,
                            phi0: (r / REACH).asin(),
                        }),
                    ),
                    stop("s", [0.0, 0.0], 0.0, RopeSide::Ccw, None),
                ],
                length: ell,
            }),
        ],
        drivers: vec![DriverDef {
            id: "turn".into(),
            joint_id: "axle".into(),
            coordinate: DriverCoordinate::Angle,
        }],
        characteristic_length: None,
    }
}

/// Independent check: the rope's length on the drum plus the straight run, at arm angle `a` with
/// the slider at distance `d`. The run leaves the drum at `asin(R/d)` from the arm.
fn wound_length(r: f64, a: f64, d: f64) -> f64 {
    (d * d - r * r).sqrt() + r * (a + (r / d).asin() - (r / REACH).asin())
}

fn assert_wound(r: f64, q: &[f64], a: f64) {
    let ell = (REACH * REACH - r * r).sqrt();
    let d = q[3].hypot(q[4]);
    assert!((q[2] - a).abs() < 1e-9, "arm at {} for {a}", q[2]);
    assert!((wound_length(r, a, d) - ell).abs() < 1e-9, "arm {a}: slider at {d}");
}

#[test]
fn a_rope_keeps_its_turns_however_far_it_winds() {
    let o = SolveOptions::default();
    const R: f64 = 0.01;
    let m = CompiledModel::compile(&winder(R)).unwrap();
    // One solve from the authored pose, both ways and past several turns.
    for a in [3.1, 3.2, 6.2, 12.0, -3.5, -9.0] {
        let p = solve_pose(&m, &[a], m.initial_q(), &o).unwrap();
        assert!(p.status.converged, "{a}: {}", p.status.message);
        assert_wound(R, &p.q, a);
        // Again from there (no history but the pose), and after reloading the model at it.
        let p2 = solve_pose(&m, &[a + 0.1], &p.q, &o).unwrap();
        assert!(p2.status.converged, "{}", p2.status.message);
        assert_wound(R, &p2.q, a + 0.1);
        let mut stored = winder(R);
        for (i, b) in stored.bodies.iter_mut().enumerate() {
            b.pose = Pose2 {
                x: p.q[3 * i],
                y: p.q[3 * i + 1],
                theta: p.q[3 * i + 2],
            };
        }
        let m2 = CompiledModel::compile(&stored).unwrap();
        let p3 = solve_pose(&m2, &[a], m2.initial_q(), &o).unwrap();
        assert!(
            p3.status.converged && p3.status.iterations == 0,
            "{}",
            p3.status.message
        );
    }
    // Sampled over two and a half turns.
    let inputs: Vec<f64> = (0..=60).map(|k| k as f64 * 0.26).collect();
    let r = sample(
        &m,
        &SampleSpec {
            inputs: inputs.clone(),
            ..Default::default()
        },
        m.initial_q(),
        &o,
    )
    .unwrap();
    assert!(r.status.converged, "{}", r.status.message);
    for (k, a) in inputs.iter().enumerate() {
        assert_wound(R, &r.q[k * 6..k * 6 + 6], *a);
    }
    // Samples further apart than half a turn, up to whole ones, also on a drum so thin that a
    // turn too few is a small error: the rope still winds the way the input went.
    for r in [R, 0.0005] {
        let m = CompiledModel::compile(&winder(r)).unwrap();
        for step in [2.0, 3.5, 5.0, 6.2, 2.0 * PI, -4.0] {
            let inputs: Vec<f64> = (0..=2).map(|k| k as f64 * step).collect();
            let spec = SampleSpec {
                inputs: inputs.clone(),
                ..Default::default()
            };
            let s = sample(&m, &spec, m.initial_q(), &o).unwrap();
            assert!(s.status.converged, "step {step}: {}", s.status.message);
            for (k, a) in inputs.iter().enumerate() {
                assert_wound(r, &s.q[k * 6..k * 6 + 6], *a);
            }
        }
    }
    // Dragged round, across half a turn from where the rope was drawn.
    let mut q = solve_pose(&m, &[3.0], m.initial_q(), &o).unwrap().q;
    for a in [3.05f64, 3.12, 3.16, 3.2, 3.3] {
        let target = DragTarget {
            body: "arm".into(),
            point: [0.1, 0.0],
            target: [0.1 * a.cos(), 0.1 * a.sin()],
        };
        let r = drag_solve(&m, &q, &target, &o).unwrap();
        assert!(r.reached, "{}", r.status.message);
        q = r.q;
        assert_wound(R, &q, a);
    }
    // Dragged most of the way round in one go, whichever way it goes.
    let mut q = m.initial_q().to_vec();
    for _ in 0..50 {
        let target = DragTarget {
            body: "arm".into(),
            point: [0.1, 0.0],
            target: [0.1 * 3.0f64.cos(), 0.1 * 3.0f64.sin()],
        };
        let r = drag_solve(&m, &q, &target, &o).unwrap();
        q = r.q;
        assert_wound(R, &q, q[2]);
        if r.settled {
            break;
        }
    }
    assert!((q[2] - 3.0).abs() < 1e-4, "arm at {}", q[2]);
}

fn track(id: &str, b: &str, axis_angle: f64) -> JointDef {
    JointDef::Prismatic(PrismaticDef {
        id: id.into(),
        body_a: "g".into(),
        body_b: b.into(),
        point_a: [0.0, 0.0],
        point_b: [0.0, 0.0],
        axis_angle,
        relative_angle: 0.0,
        limits: None,
    })
}

/// A rope from a fixed anchor under a pulley (on a vertical slide) to a horizontal slider.
fn under_pulley() -> SolverModel {
    let (r, x): (f64, f64) = (0.02, 0.1);
    let run = (x * x - r * r).sqrt();
    SolverModel {
        ground: ground(Pose2::default()),
        bodies: vec![body("p", 0.0, 0.0), body("e", x, 0.0)],
        joints: vec![
            track("v", "p", PI / 2.0),
            track("h", "e", 0.0),
            JointDef::Rope(RopeDef {
                id: "rope".into(),
                elements: vec![
                    stop("g", [-x, 0.0], 0.0, RopeSide::Ccw, None),
                    stop("p", [0.0, 0.0], r, RopeSide::Ccw, None),
                    stop("e", [0.0, 0.0], 0.0, RopeSide::Ccw, None),
                ],
                length: 2.0 * run + r * 2.0 * (r / x).asin(),
            }),
        ],
        drivers: vec![DriverDef {
            id: "lift".into(),
            joint_id: "v".into(),
            coordinate: DriverCoordinate::Displacement,
        }],
        characteristic_length: None,
    }
}

#[test]
fn a_pulley_that_leaves_its_rope_is_reported() {
    let o = SolveOptions::default();
    let m = CompiledModel::compile(&under_pulley()).unwrap();
    let solve = |y: f64| solve_pose(&m, &[y], m.initial_q(), &o).unwrap();
    assert!(solve(0.01).status.converged);
    // At y = r the rope just runs straight past the pulley: still touching.
    let touch = solve(0.02);
    assert!(touch.status.converged, "{}", touch.status.message);
    let up = solve(0.05);
    assert!(!up.status.converged);
    assert_eq!(up.status.conflicting_constraints, vec!["rope".to_string()]);
    assert!(up.status.message.contains("no longer touches"), "{}", up.status.message);
    // Sampling stops where it leaves, and says why.
    let inputs: Vec<f64> = (0..=40).map(|k| k as f64 * 0.001).collect();
    let spec = SampleSpec {
        inputs,
        ..Default::default()
    };
    let r = sample(&m, &spec, m.initial_q(), &o).unwrap();
    assert_eq!(r.stopped_at, Some(21), "{}", r.status.message);
    assert!(r.status.message.contains("no longer touches"));
    // A drag stops there: the part does not follow the pointer into an impossible pose.
    let mut q = m.initial_q().to_vec();
    for _ in 0..50 {
        let target = DragTarget {
            body: "p".into(),
            point: [0.0, 0.0],
            target: [0.0, 0.05],
        };
        let r = drag_solve(&m, &q, &target, &o).unwrap();
        assert!(r.status.converged, "{}", r.status.message);
        q = r.q;
        if r.settled {
            break;
        }
    }
    assert!(q[1] <= 0.02 + 1e-6 && q[1] > 0.015, "pulley at {}", q[1]);
    // Where the drag left it is a pose the mechanism still loads and holds.
    let again = solve_pose(&m, &[q[1]], &q, &o).unwrap();
    assert!(again.status.converged, "{}", again.status.message);
}

#[test]
fn stops_that_overlap_are_reported() {
    // An anchor on a slider, driven into the drum its rope winds on.
    let r: f64 = 0.02;
    let model = SolverModel {
        ground: ground(Pose2::default()),
        bodies: vec![body("drum", 0.0, 0.0), body("s", -0.1, 0.0)],
        joints: vec![
            JointDef::Revolute(RevoluteDef {
                id: "axle".into(),
                body_a: "g".into(),
                body_b: "drum".into(),
                point_a: [0.0, 0.0],
                point_b: [0.0, 0.0],
                limits: None,
            }),
            track("h", "s", 0.0),
            JointDef::Rope(RopeDef {
                id: "rope".into(),
                elements: vec![
                    stop("s", [0.0, 0.0], 0.0, RopeSide::Ccw, None),
                    stop(
                        "drum",
                        [0.0, 0.0],
                        r,
                        RopeSide::Ccw,
                        Some(DrumRef {
                            theta0: 0.0,
                            phi0: -(r / 0.1).asin(),
                        }),
                    ),
                ],
                length: (0.01 - r * r).sqrt(),
            }),
        ],
        drivers: vec![DriverDef {
            id: "push".into(),
            joint_id: "h".into(),
            coordinate: DriverCoordinate::Displacement,
        }],
        characteristic_length: None,
    };
    let o = SolveOptions::default();
    let m = CompiledModel::compile(&model).unwrap();
    assert!(solve_pose(&m, &[-0.021], m.initial_q(), &o).unwrap().status.converged);
    for x in [-0.0199, -0.01, -0.001] {
        let p = solve_pose(&m, &[x], m.initial_q(), &o).unwrap();
        assert!(!p.status.converged, "x = {x}");
        assert!(p.status.message.contains("overlap"), "{}", p.status.message);
    }
    let spec = SampleSpec {
        inputs: (0..=90).map(|k| -0.1 + 0.001 * k as f64).collect(),
        ..Default::default()
    };
    let s = sample(&m, &spec, m.initial_q(), &o).unwrap();
    let k = s.stopped_at.expect("stops at the drum");
    assert!((79..=81).contains(&k), "stopped at {k}");
    assert!(s.codes[..k].iter().all(|&c| c == SAMPLE_VALID) && s.codes[k] == SAMPLE_UNSOLVED);
    assert!(s.status.message.contains("overlap"), "{}", s.status.message);
}

#[test]
fn a_rope_with_nothing_to_move_is_a_status_not_a_crash() {
    let mut model = route(Pose2::default());
    model.bodies.clear();
    let with = |length: f64| {
        let mut m = model.clone();
        m.joints = vec![JointDef::Rope(RopeDef {
            id: "rope".into(),
            elements: vec![
                stop("g", [0.0, 0.0], 0.0, RopeSide::Ccw, None),
                stop("g", [0.1, 0.0], 0.0, RopeSide::Ccw, None),
            ],
            length,
        })];
        let m = CompiledModel::compile(&m).unwrap();
        let o = SolveOptions::default();
        assert_eq!(dof(&m, &[], &o).unwrap().redundant_equations, 1);
        assert_eq!(velocities(&m, &[], &[], &o).unwrap().rates.len(), 0);
        solve_pose(&m, &[], &[], &o).unwrap().status
    };
    assert!(with(0.1).converged);
    let s = with(0.2);
    assert!(!s.converged);
    assert_eq!(s.conflicting_constraints, vec!["rope".to_string()]);
}
