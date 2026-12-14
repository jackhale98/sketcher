//! Residual, Jacobian (analytic vs finite difference), invariance and model-validation tests.

use kinematics_core::constraints::{eval_jacobian, eval_residual, world_point};
use kinematics_core::{
    BodyDef, CompiledModel, DriverCoordinate, DriverDef, GroundDef, JointDef, Pose2, RevoluteDef, SolveOptions,
    SolverError, SolverModel, solve_pose,
};
use proptest::prelude::*;

fn rev(id: &str, a: &str, b: &str, pa: [f64; 2], pb: [f64; 2]) -> JointDef {
    JointDef::Revolute(RevoluteDef {
        id: id.into(),
        body_a: a.into(),
        body_b: b.into(),
        point_a: pa,
        point_b: pb,
        limits: None,
    })
}

fn body(id: &str, x: f64, y: f64, theta: f64) -> BodyDef {
    BodyDef {
        id: id.into(),
        pose: Pose2 { x, y, theta },
        geometry: vec![],
    }
}

fn driver(id: &str, joint: &str) -> DriverDef {
    DriverDef {
        id: id.into(),
        joint_id: joint.into(),
        coordinate: DriverCoordinate::Angle,
    }
}

/// A closed triangle of two moving bodies and ground with off-axis pivot points, so every
/// Jacobian entry is exercised. (Structurally rigid; used only for residual/Jacobian tests.)
fn chain_model(ground: Pose2) -> SolverModel {
    SolverModel {
        ground: GroundDef {
            id: "g".into(),
            pose: ground,
            geometry: vec![],
        },
        bodies: vec![body("a", 0.1, 0.2, 0.3), body("b", -0.2, 0.05, -1.1)],
        joints: vec![
            rev("ga", "g", "a", [0.03, -0.01], [0.02, 0.04]),
            rev("ab", "a", "b", [0.11, 0.02], [-0.05, 0.07]),
            rev("bg", "b", "g", [0.09, -0.03], [0.21, 0.06]),
        ],
        drivers: vec![driver("d", "ga")],
        characteristic_length: None,
    }
}

#[test]
fn revolute_residual_is_point_mismatch() {
    let m = CompiledModel::compile(&chain_model(Pose2::default())).unwrap();
    let q = [0.1, 0.2, 0.3, -0.2, 0.05, -1.1];
    let phi = eval_residual(&m, &q, &[0.7]);
    let pa = world_point(0.0, 0.0, 0.0, [0.03, -0.01]);
    let pb = world_point(0.1, 0.2, 0.3, [0.02, 0.04]);
    assert!((phi[0] - (pa[0] - pb[0])).abs() < 1e-15);
    assert!((phi[1] - (pa[1] - pb[1])).abs() < 1e-15);
    // Driver row: theta_a - theta_g - u
    assert!((phi[6] - (0.3 - 0.0 - 0.7)).abs() < 1e-15);
}

#[test]
fn revolute_residual_zero_when_assembled() {
    let m = CompiledModel::compile(&SolverModel {
        ground: GroundDef {
            id: "g".into(),
            pose: Pose2::default(),
            geometry: vec![],
        },
        bodies: vec![body("a", 0.0, 0.0, 0.9)],
        joints: vec![rev("ga", "g", "a", [0.0, 0.0], [0.0, 0.0])],
        drivers: vec![],
        characteristic_length: Some(0.1),
    })
    .unwrap();
    assert_eq!(eval_residual(&m, &[0.0, 0.0, 0.9], &[]), vec![0.0, 0.0]);
}

proptest! {
    #[test]
    fn analytic_jacobian_matches_finite_difference(
        q in prop::collection::vec(-2.0f64..2.0, 6),
        gx in -1.0f64..1.0, gy in -1.0f64..1.0, gt in -3.0f64..3.0,
    ) {
        let m = CompiledModel::compile(&chain_model(Pose2 { x: gx, y: gy, theta: gt })).unwrap();
        let (rows, cols) = (m.n_rows(), m.n_coords());
        let j = eval_jacobian(&m, &q);
        let h = 1e-6;
        for c in 0..cols {
            let mut qp = q.clone();
            let mut qm = q.clone();
            qp[c] += h;
            qm[c] -= h;
            let fp = eval_residual(&m, &qp, &[0.4]);
            let fm = eval_residual(&m, &qm, &[0.4]);
            for r in 0..rows {
                let fd = (fp[r] - fm[r]) / (2.0 * h);
                let an = j[r * cols + c];
                prop_assert!((fd - an).abs() <= 1e-7 * (1.0 + an.abs()),
                    "J[{r},{c}]: analytic {an}, fd {fd}");
            }
        }
    }

    /// Moving the ground frame of the four-bar fixture by a rigid transform moves the
    /// solution by the same transform when the guess is transformed the same way.
    #[test]
    fn solution_is_rigid_transform_invariant(
        tx in -1.0f64..1.0, ty in -1.0f64..1.0, tt in -3.1f64..3.1, u in -3.1f64..3.1,
    ) {
        let opts = SolveOptions::default();
        let base_model = four_bar_model();
        let base = CompiledModel::compile(&base_model).unwrap();
        let r0 = solve_pose(&base, &[u], base.initial_q(), &opts).unwrap();
        prop_assume!(r0.status.converged);

        let transform = |q: &[f64]| -> Vec<f64> {
            q.chunks(3).flat_map(|p| {
                let w = world_point(tx, ty, tt, [p[0], p[1]]);
                [w[0], w[1], p[2] + tt]
            }).collect()
        };
        // Transform the whole model (ground and authored poses) so the characteristic length
        // and the starting point are the transformed originals.
        let mut moved_model = base_model.clone();
        moved_model.ground.pose = Pose2 { x: tx, y: ty, theta: tt };
        for b in &mut moved_model.bodies {
            let t = transform(&[b.pose.x, b.pose.y, b.pose.theta]);
            b.pose = Pose2 { x: t[0], y: t[1], theta: t[2] };
        }
        let moved = CompiledModel::compile(&moved_model).unwrap();
        let r1 = solve_pose(&moved, &[u], moved.initial_q(), &opts).unwrap();
        prop_assert!(r1.status.converged, "{}", r1.status.message);
        // Both results satisfy the constraints to residual_tol (dimensionless). Allow 100x
        // that, in metres (× L) for positions and in radians for angles, for round-off in
        // the transformed iterates.
        let l = base.characteristic_length();
        for (i, (g, w)) in r1.q.iter().zip(&transform(&r0.q)).enumerate() {
            let (err, lim) = if i % 3 == 2 {
                ((g - w).sin().atan2((g - w).cos()).abs(), 100.0 * opts.residual_tol)
            } else {
                ((g - w).abs(), 100.0 * opts.residual_tol * l)
            };
            prop_assert!(err <= lim, "q[{i}]: {g} vs {w} (err {err:e} > {lim:e})");
        }
    }
}

fn four_bar_model() -> SolverModel {
    #[derive(serde::Deserialize)]
    struct F {
        model: SolverModel,
    }
    let f: F = serde_json::from_str(include_str!("../../../fixtures/mechanisms/four-bar-crank-rocker.json")).unwrap();
    f.model
}

#[test]
fn redundant_but_consistent_constraints_are_reported() {
    // Two identical revolutes pin the same body to ground: consistent, one redundant pair.
    let m = CompiledModel::compile(&SolverModel {
        ground: GroundDef {
            id: "g".into(),
            pose: Pose2::default(),
            geometry: vec![],
        },
        bodies: vec![body("a", 0.01, -0.02, 0.2)],
        joints: vec![
            rev("r1", "g", "a", [0.0, 0.0], [0.0, 0.0]),
            rev("r2", "g", "a", [0.0, 0.0], [0.0, 0.0]),
        ],
        drivers: vec![driver("d", "r1")],
        characteristic_length: Some(0.1),
    })
    .unwrap();
    let r = solve_pose(&m, &[0.5], m.initial_q(), &SolveOptions::default()).unwrap();
    assert!(r.status.converged, "{}", r.status.message);
    assert_eq!(r.status.rank, 3);
    assert!(r.status.redundant_constraints.contains(&"r1".to_string()));
    assert!(r.status.redundant_constraints.contains(&"r2".to_string()));
    assert!(!r.status.redundant_constraints.contains(&"d".to_string()));
    assert!((r.q[2] - 0.5).abs() < 1e-12);
}

#[test]
fn under_constrained_body_does_not_drift() {
    // Body pinned at one point, no driver: free to rotate. Minimum-norm steps keep theta.
    let m = CompiledModel::compile(&SolverModel {
        ground: GroundDef {
            id: "g".into(),
            pose: Pose2::default(),
            geometry: vec![],
        },
        bodies: vec![body("a", 0.003, 0.001, 0.75)],
        joints: vec![rev("r", "g", "a", [0.0, 0.0], [0.0, 0.0])],
        drivers: vec![],
        characteristic_length: Some(0.1),
    })
    .unwrap();
    let r = solve_pose(&m, &[], m.initial_q(), &SolveOptions::default()).unwrap();
    assert!(r.status.converged);
    assert!((r.q[2] - 0.75).abs() < 1e-12, "theta drifted to {}", r.q[2]);
}

#[test]
fn non_finite_input_is_reported_not_solved() {
    let m = CompiledModel::compile(&chain_model(Pose2::default())).unwrap();
    let r = solve_pose(&m, &[f64::NAN], m.initial_q(), &SolveOptions::default()).unwrap();
    assert!(!r.status.converged);
    assert!(r.status.message.contains("non-finite"));
}

#[test]
fn wrong_lengths_are_contract_errors() {
    let m = CompiledModel::compile(&chain_model(Pose2::default())).unwrap();
    let e = solve_pose(&m, &[], m.initial_q(), &SolveOptions::default()).unwrap_err();
    assert!(matches!(e, SolverError::WrongLength { what: "inputs", .. }));
    let e = solve_pose(&m, &[0.0], &[0.0; 3], &SolveOptions::default()).unwrap_err();
    assert!(matches!(e, SolverError::WrongLength { what: "guess", .. }));
}

#[test]
fn invalid_models_are_rejected() {
    type Mutation = Box<dyn Fn(&mut SolverModel)>;
    let cases: Vec<(&str, Mutation)> = vec![
        (
            "unknown body",
            Box::new(|m| m.joints.push(rev("x", "g", "nope", [0.0; 2], [0.0; 2]))),
        ),
        (
            "duplicate body id",
            Box::new(|m| m.bodies.push(body("a", 0.0, 0.0, 0.0))),
        ),
        (
            "connects a body to itself",
            Box::new(|m| m.joints.push(rev("x", "a", "a", [0.0; 2], [0.0; 2]))),
        ),
        (
            "duplicate joint/driver id",
            Box::new(|m| m.joints.push(rev("ga", "g", "b", [0.0; 2], [0.0; 2]))),
        ),
        ("unknown joint", Box::new(|m| m.drivers.push(driver("d2", "nope")))),
        ("more than one driver", Box::new(|m| m.drivers.push(driver("d2", "ga")))),
        ("non-finite", Box::new(|m| m.bodies[0].pose.x = f64::INFINITY)),
        (
            "characteristicLength",
            Box::new(|m| m.characteristic_length = Some(-1.0)),
        ),
    ];
    for (needle, mutate) in cases {
        let mut model = chain_model(Pose2::default());
        mutate(&mut model);
        match CompiledModel::compile(&model) {
            Err(SolverError::InvalidModel(msg)) => assert!(msg.contains(needle), "'{msg}' lacks '{needle}'"),
            other => panic!("expected InvalidModel containing '{needle}', got {other:?}"),
        }
    }
}

#[test]
fn model_json_rejects_unknown_fields_and_kinds() {
    let bad_kind = r#"{"ground":{"id":"g"},"bodies":[],"joints":[{"kind":"cam","id":"x"}]}"#;
    assert!(SolverModel::from_json(bad_kind).is_err());
    let extra = r#"{"ground":{"id":"g"},"bodies":[],"joints":[],"wat":1}"#;
    assert!(SolverModel::from_json(extra).is_err());
}
