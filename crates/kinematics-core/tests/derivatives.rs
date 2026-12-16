//! ADR-004: analytic derivatives against finite differences for every primitive equation,
//! on random configurations, plus residual checks for the M3 joint kinds.

use kinematics_core::constraints::{eval_gamma, eval_jacobian, eval_joint_coords, eval_residual, world_point};
use kinematics_core::{
    BodyDef, CompiledModel, DriverCoordinate, DriverDef, FixedDef, GearDef, GearMesh, GroundDef, JointDef, PathDef,
    PathOrientation, PathSeg, PinInSlotDef, PinOnPathDef, Pose2, PrismaticDef, RackPinionDef, RangeLimit, RevoluteDef,
    SolveOptions, SolverError, SolverModel, accelerations, velocities,
};
use proptest::prelude::*;

fn body(id: &str) -> BodyDef {
    BodyDef {
        id: id.into(),
        pose: Pose2::default(),
        geometry: vec![],
    }
}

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

fn drv(id: &str, joint: &str, c: DriverCoordinate) -> DriverDef {
    DriverDef {
        id: id.into(),
        joint_id: joint.into(),
        coordinate: c,
    }
}

fn on_path(id: &str, a: &str, b: &str, path: PathDef, pin: [f64; 2], o: PathOrientation, rel: f64) -> JointDef {
    JointDef::PinOnPath(PinOnPathDef {
        id: id.into(),
        body_a: a.into(),
        body_b: b.into(),
        path,
        pin,
        orientation: o,
        relative_angle: rel,
        limits: None,
    })
}

/// A smooth open path: line, tangent arc, then a cubic leaving along the arc's end tangent.
fn smooth_path() -> PathDef {
    use std::f64::consts::PI;
    PathDef {
        segments: vec![
            PathSeg::Line {
                a: [0.0, 0.0],
                b: [0.04, 0.0],
            },
            PathSeg::Arc {
                center: [0.04, 0.02],
                radius: 0.02,
                start: -PI / 2.0,
                sweep: PI / 2.0,
            },
            PathSeg::Cubic {
                p0: [0.06, 0.02],
                p1: [0.03, 0.06],
                t0: [0.0, 0.05],
                t1: [-0.03, 0.02],
            },
        ],
        closed: false,
    }
}

fn circle_path(c: [f64; 2], r: f64, start: f64, sweep: f64) -> PathDef {
    PathDef {
        segments: vec![PathSeg::Arc {
            center: c,
            radius: r,
            start,
            sweep,
        }],
        closed: true,
    }
}

const N_BODIES: usize = 8;
const N_COORDS: usize = 3 * N_BODIES + 4; // four path joints
const N_INPUTS: usize = 4;

/// Every joint kind, with ground on side A and on side B, off-axis points, and both driver
/// kinds. Not assembled: only residuals and derivatives are tested on it.
fn kitchen_sink(ground: Pose2) -> SolverModel {
    SolverModel {
        ground: GroundDef {
            id: "g".into(),
            pose: ground,
            geometry: vec![],
        },
        bodies: ["a", "b", "c", "d", "e", "f", "h", "k"]
            .iter()
            .map(|i| body(i))
            .collect(),
        joints: vec![
            rev("ga", "g", "a", [0.03, -0.01], [0.02, 0.04]),
            JointDef::Prismatic(PrismaticDef {
                id: "ab".into(),
                body_a: "a".into(),
                body_b: "b".into(),
                point_a: [0.05, 0.01],
                point_b: [-0.02, 0.03],
                axis_angle: 0.4,
                relative_angle: 0.2,
                limits: None,
            }),
            JointDef::Prismatic(PrismaticDef {
                id: "gc".into(),
                body_a: "g".into(),
                body_b: "c".into(),
                point_a: [0.1, -0.05],
                point_b: [0.01, 0.0],
                axis_angle: -1.1,
                relative_angle: 0.0,
                limits: None,
            }),
            JointDef::Fixed(FixedDef {
                id: "ad".into(),
                body_a: "a".into(),
                body_b: "d".into(),
                point_a: [0.07, 0.02],
                point_b: [0.0, -0.04],
                relative_angle: 0.9,
            }),
            JointDef::PinInSlot(PinInSlotDef {
                id: "ce".into(),
                body_a: "c".into(),
                body_b: "e".into(),
                slot_start: [-0.03, 0.02],
                slot_end: [0.06, 0.05],
                pin: [0.015, -0.02],
                limits: None,
            }),
            JointDef::PinInSlot(PinInSlotDef {
                id: "eg".into(),
                body_a: "e".into(),
                body_b: "g".into(),
                slot_start: [0.0, 0.0],
                slot_end: [0.0, 0.08],
                pin: [0.2, 0.1],
                limits: None,
            }),
            rev("gf", "f", "g", [0.0, 0.0], [0.15, 0.02]),
            JointDef::Gear(GearDef {
                id: "af".into(),
                body_a: "a".into(),
                body_b: "f".into(),
                radius_a: 0.03,
                radius_b: 0.045,
                mesh: GearMesh::External,
                theta_a0: 0.1,
                theta_b0: -0.3,
            }),
            on_path(
                "gh",
                "g",
                "h",
                smooth_path(),
                [0.01, -0.02],
                PathOrientation::Tangent,
                0.3,
            ),
            on_path(
                "hk",
                "h",
                "k",
                circle_path([0.01, 0.0], 0.03, 0.3, 2.0 * std::f64::consts::PI),
                [-0.02, 0.01],
                PathOrientation::Fixed,
                0.4,
            ),
            on_path(
                "gk",
                "g",
                "k",
                circle_path([0.1, 0.1], 0.05, 0.0, -2.0 * std::f64::consts::PI),
                [0.0, 0.03],
                PathOrientation::Tangent,
                -0.2,
            ),
            on_path(
                "af2",
                "a",
                "e",
                smooth_path(),
                [0.012, 0.004],
                PathOrientation::Free,
                0.0,
            ),
            // Rack and pinion (ADR-014): pinion a (pinned to ground), rack c (slides on ground).
            JointDef::RackPinion(RackPinionDef {
                id: "ac".into(),
                body_a: "a".into(),
                body_b: "c".into(),
                radius: 0.025,
                axis_angle: 0.7,
                theta_a0: 0.2,
                origin_b0: [0.01, -0.03],
            }),
        ],
        drivers: vec![
            drv("d-ga", "ga", DriverCoordinate::Angle),
            drv("d-ab", "ab", DriverCoordinate::Displacement),
            drv("d-ce", "ce", DriverCoordinate::Displacement),
            drv("d-gh", "gh", DriverCoordinate::Displacement),
        ],
        characteristic_length: Some(0.1),
    }
}

fn fd_jacobian(m: &CompiledModel, q: &[f64], u: &[f64], h: f64) -> Vec<f64> {
    let (rows, n) = (m.n_rows(), m.n_coords());
    let mut out = vec![0.0; rows * n];
    for c in 0..n {
        let mut qp = q.to_vec();
        let mut qm = q.to_vec();
        qp[c] += h;
        qm[c] -= h;
        let rp = eval_residual(m, &qp, u);
        let rm = eval_residual(m, &qm, u);
        for r in 0..rows {
            out[r * n + c] = (rp[r] - rm[r]) / (2.0 * h);
        }
    }
    out
}

fn mat_vec(j: &[f64], rows: usize, n: usize, v: &[f64]) -> Vec<f64> {
    (0..rows).map(|r| (0..n).map(|c| j[r * n + c] * v[c]).sum()).collect()
}

fn coords() -> impl Strategy<Value = Vec<f64>> {
    prop::collection::vec(-0.3f64..0.3, N_COORDS).prop_map(|mut v| {
        for i in 0..N_BODIES {
            v[3 * i + 2] *= 10.0; // angles in ±3 rad
        }
        v
    })
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(200))]

    #[test]
    fn jacobian_matches_finite_differences(q in coords(), u in prop::collection::vec(-1.0f64..1.0, N_INPUTS), gx in -0.2f64..0.2, gt in -3.0f64..3.0) {
        let m = CompiledModel::compile(&kitchen_sink(Pose2 { x: gx, y: -gx, theta: gt })).unwrap();
        let ja = eval_jacobian(&m, &q);
        let jf = fd_jacobian(&m, &q, &u, 1e-6);
        for (a, f) in ja.iter().zip(&jf) {
            prop_assert!((a - f).abs() <= 1e-7 * (1.0 + a.abs()), "analytic {a} vs fd {f}");
        }
    }

    /// γ = (Φ_q q')_q q' = d/dε [J(q + ε q') q'] at ε = 0.
    #[test]
    fn gamma_matches_finite_differences(q in coords(), qd in prop::collection::vec(-2.0f64..2.0, N_COORDS)) {
        let m = CompiledModel::compile(&kitchen_sink(Pose2 { x: 0.01, y: 0.02, theta: 0.3 })).unwrap();
        let (rows, n) = (m.n_rows(), m.n_coords());
        // Central differences at h and h/2, combined (Richardson) to cancel the h² error: on a
        // tightly curving path with a fast q' that error alone can reach the tolerance (seen in CI
        // 2026-12-16, row 16: the plain difference was 1e-5 off and converged on the analytic
        // value as h², so the reference was wrong, not γ).
        let central = |h: f64| {
            let qp: Vec<f64> = q.iter().zip(&qd).map(|(a, b)| a + h * b).collect();
            let qm: Vec<f64> = q.iter().zip(&qd).map(|(a, b)| a - h * b).collect();
            let jp = mat_vec(&eval_jacobian(&m, &qp), rows, n, &qd);
            let jm = mat_vec(&eval_jacobian(&m, &qm), rows, n, &qd);
            jp.iter().zip(&jm).map(|(p, q)| (p - q) / (2.0 * h)).collect::<Vec<f64>>()
        };
        // Small steps, so that a difference rarely straddles a join where the path's curvature
        // (and so γ) jumps.
        let h = 1e-6;
        let (f1, f2) = (central(h), central(h / 2.0));
        let g = eval_gamma(&m, &q, &qd);
        for r in 0..rows {
            let f = (4.0 * f2[r] - f1[r]) / 3.0;
            prop_assert!((g[r] - f).abs() <= 1e-6 * (1.0 + g[r].abs()), "row {r}: analytic {} vs fd {f}", g[r]);
        }
    }

    /// Φ_s: driver rows depend on inputs with coefficient −1, other rows not at all.
    #[test]
    fn input_derivative_matches_finite_differences(q in coords(), u in prop::collection::vec(-1.0f64..1.0, N_INPUTS)) {
        let m = CompiledModel::compile(&kitchen_sink(Pose2::default())).unwrap();
        let rows = m.n_rows();
        let nj = m.n_joint_rows();
        for k in 0..N_INPUTS {
            let mut up = u.clone();
            let mut um = u.clone();
            up[k] += 1e-6;
            um[k] -= 1e-6;
            let rp = eval_residual(&m, &q, &up);
            let rm = eval_residual(&m, &q, &um);
            for r in 0..rows {
                let d = (rp[r] - rm[r]) / 2e-6;
                let expect = if r == nj + k { -1.0 } else { 0.0 };
                prop_assert!((d - expect).abs() < 1e-8, "row {r} input {k}: {d}");
            }
        }
    }

    /// Rigid motion of the whole scene (ground included) leaves every residual unchanged.
    #[test]
    fn residuals_invariant_under_rigid_motion(q in coords(), u in prop::collection::vec(-1.0f64..1.0, N_INPUTS), tx in -1.0f64..1.0, ty in -1.0f64..1.0, rt in -3.0f64..3.0) {
        let g0 = Pose2 { x: 0.02, y: -0.01, theta: 0.2 };
        let m0 = CompiledModel::compile(&kitchen_sink(g0)).unwrap();
        let p = world_point(tx, ty, rt, [g0.x, g0.y]);
        let m1 = CompiledModel::compile(&kitchen_sink(Pose2 { x: p[0], y: p[1], theta: g0.theta + rt })).unwrap();
        let mut q1 = q.clone();
        for i in 0..N_BODIES {
            let w = world_point(tx, ty, rt, [q[3 * i], q[3 * i + 1]]);
            q1[3 * i] = w[0];
            q1[3 * i + 1] = w[1];
            q1[3 * i + 2] = q[3 * i + 2] + rt;
        }
        let r0 = eval_residual(&m0, &q, &u);
        let r1 = eval_residual(&m1, &q1, &u);
        // Coincident-point rows are a world vector (they rotate with the scene); every other
        // row is a scalar and must be unchanged. Coincident rows: joints ga, ad, gf; path-point
        // rows: gh, hk, gk, af2 (path coordinates are unchanged by the motion).
        let pairs = [(0, 1), (6, 7), (11, 12), (14, 15), (17, 18), (20, 21), (23, 24)];
        for &(i, k) in &pairs {
            let rot = world_point(0.0, 0.0, rt, [r0[i], r0[k]]);
            prop_assert!((rot[0] - r1[i]).abs() < 1e-12 && (rot[1] - r1[k]).abs() < 1e-12);
        }
        for r in 0..r0.len() {
            if pairs.iter().any(|&(i, k)| r == i || r == k) { continue; }
            prop_assert!((r0[r] - r1[r]).abs() < 1e-12, "row {r}: {} vs {}", r0[r], r1[r]);
        }
    }
}

#[test]
fn prismatic_residual_and_displacement() {
    // Slider body s on ground along 30°, starting at (0.1, 0.05), relative angle 0.
    let ang = 30f64.to_radians();
    let model = SolverModel {
        ground: GroundDef {
            id: "g".into(),
            pose: Pose2::default(),
            geometry: vec![],
        },
        bodies: vec![body("s")],
        joints: vec![JointDef::Prismatic(PrismaticDef {
            id: "p".into(),
            body_a: "g".into(),
            body_b: "s".into(),
            point_a: [0.1, 0.05],
            point_b: [0.0, 0.0],
            axis_angle: ang,
            relative_angle: 0.0,
            limits: Some(RangeLimit {
                min: Some(0.0),
                max: Some(0.05),
            }),
        })],
        drivers: vec![drv("d", "p", DriverCoordinate::Displacement)],
        characteristic_length: Some(0.1),
    };
    let m = CompiledModel::compile(&model).unwrap();
    let d = 0.037;
    let q = [0.1 + d * ang.cos(), 0.05 + d * ang.sin(), 0.0];
    let phi = eval_residual(&m, &q, &[d]);
    assert!(phi.iter().all(|v| v.abs() < 1e-15), "{phi:?}");
    assert!((eval_joint_coords(&m, &q)[0] - d).abs() < 1e-15);
    // Off the line by 1 mm along the normal: first row is the offset; rotate 0.1 rad: second row.
    let q2 = [q[0] - 0.001 * ang.sin(), q[1] + 0.001 * ang.cos(), 0.1];
    let phi2 = eval_residual(&m, &q2, &[d]);
    assert!(
        (phi2[0] - 0.001).abs() < 1e-15 && (phi2[1] - 0.1).abs() < 1e-15,
        "{phi2:?}"
    );
}

#[test]
fn pin_in_slot_and_gear_residuals() {
    let model = SolverModel {
        ground: GroundDef {
            id: "g".into(),
            pose: Pose2::default(),
            geometry: vec![],
        },
        bodies: vec![body("pin"), body("ga"), body("gb")],
        joints: vec![
            JointDef::PinInSlot(PinInSlotDef {
                id: "s".into(),
                body_a: "g".into(),
                body_b: "pin".into(),
                slot_start: [0.0, 0.0],
                slot_end: [0.0, 0.1],
                pin: [0.0, 0.0],
                limits: None,
            }),
            rev("ra", "g", "ga", [0.2, 0.0], [0.0, 0.0]),
            rev("rb", "g", "gb", [0.25, 0.0], [0.0, 0.0]),
            JointDef::Gear(GearDef {
                id: "gear".into(),
                body_a: "ga".into(),
                body_b: "gb".into(),
                radius_a: 0.02,
                radius_b: 0.03,
                mesh: GearMesh::External,
                theta_a0: 0.0,
                theta_b0: 0.0,
            }),
        ],
        drivers: vec![],
        characteristic_length: Some(0.1),
    };
    let m = CompiledModel::compile(&model).unwrap();
    // Pin at (0.004, 0.06): 4 mm off the slot line (residual = n·d with n = (−1, 0)), 60 mm along.
    let q = [0.004, 0.06, 0.7, 0.2, 0.0, 0.3, 0.25, 0.0, -0.2];
    let phi = eval_residual(&m, &q, &[]);
    assert!((phi[0] + 0.004).abs() < 1e-15, "{phi:?}");
    assert!((eval_joint_coords(&m, &q)[0] - 0.06).abs() < 1e-15);
    // Gear: 0.02·0.3 + 0.03·(−0.2) = 0 → meshing exactly (external: opposite directions).
    assert!(phi[5].abs() < 1e-15, "{phi:?}");
}

#[test]
fn gear_bodies_must_be_pinned_to_ground() {
    let mut model = kitchen_sink(Pose2::default());
    model.joints.retain(|j| j.id() != "gf");
    let e = CompiledModel::compile(&model).unwrap_err();
    assert!(
        matches!(&e, SolverError::InvalidModel(m) if m.contains("pinned to ground")),
        "{e}"
    );
}

#[test]
fn driver_coordinate_must_match_joint() {
    let mut model = kitchen_sink(Pose2::default());
    model.drivers[0].coordinate = DriverCoordinate::Displacement; // on a revolute
    assert!(CompiledModel::compile(&model).is_err());
    let mut model = kitchen_sink(Pose2::default());
    model.drivers = vec![drv("x", "ad", DriverCoordinate::Angle)]; // fixed joint has no coordinate
    assert!(CompiledModel::compile(&model).is_err());
}

#[test]
fn rate_functions_check_lengths() {
    let m = CompiledModel::compile(&kitchen_sink(Pose2::default())).unwrap();
    let o = SolveOptions::default();
    assert!(velocities(&m, &[0.0; 18], &[0.0; 2], &o).is_err());
    assert!(accelerations(&m, &[0.0; 18], &[0.0; 17], &[0.0; 3], &o).is_err());
}

/// The case CI drew on 2026-12-16 (a fast q' along the tightly curving test path): γ against a
/// Richardson-extrapolated difference.
#[test]
fn gamma_on_a_tight_path_at_speed() {
    let m = CompiledModel::compile(&kitchen_sink(Pose2 {
        x: 0.01,
        y: 0.02,
        theta: 0.3,
    }))
    .unwrap();
    let (rows, n) = (m.n_rows(), m.n_coords());
    let mut q = vec![0.0; n];
    let mut qd = vec![0.0; n];
    q[3 * N_BODIES] = 0.11817120440116065;
    qd[3 * N_BODIES] = -1.9209391320278855;
    let central = |h: f64| {
        let qp: Vec<f64> = q.iter().zip(&qd).map(|(a, b)| a + h * b).collect();
        let qm: Vec<f64> = q.iter().zip(&qd).map(|(a, b)| a - h * b).collect();
        let jp = mat_vec(&eval_jacobian(&m, &qp), rows, n, &qd);
        let jm = mat_vec(&eval_jacobian(&m, &qm), rows, n, &qd);
        jp.iter()
            .zip(&jm)
            .map(|(p, q)| (p - q) / (2.0 * h))
            .collect::<Vec<f64>>()
    };
    let (f1, f2) = (central(1e-6), central(5e-7));
    let g = eval_gamma(&m, &q, &qd);
    for r in 0..rows {
        let f = (4.0 * f2[r] - f1[r]) / 3.0;
        assert!(
            (g[r] - f).abs() <= 1e-6 * (1.0 + g[r].abs()),
            "row {r}: analytic {} vs fd {f}",
            g[r]
        );
    }
}
