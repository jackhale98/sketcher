//! Performance budgets (plan §14.4), native. Ignored by default; run with
//! `cargo test --release -p kinematics-core --test budgets -- --ignored --nocapture`.
//! The browser (WASM) numbers come from the app's #solver-check page.

use std::time::Instant;

use kinematics_core::constraints::world_point;
use kinematics_core::{
    CompiledModel, DragTarget, SampleSpec, SolveOptions, SolverModel, drag_solve, sample, solve_pose,
};
use serde_json::Value;

fn fixture(name: &str) -> (CompiledModel, Value) {
    let text = std::fs::read_to_string(format!(
        "{}/../../fixtures/mechanisms/{name}.json",
        env!("CARGO_MANIFEST_DIR")
    ))
    .unwrap();
    let v: Value = serde_json::from_str(&text).unwrap();
    let model: SolverModel = serde_json::from_value(v["model"].clone()).unwrap();
    (CompiledModel::compile(&model).unwrap(), v)
}

const NAMES: &[&str] = &[
    "four-bar-crank-rocker",
    "slider-crank",
    "slider-crank-offset",
    "gear-pair-external",
    "gear-pair-internal",
    "quick-return",
    "compound-gripper",
    "four-bar-change-point",
    "parallel-cranks-redundant",
    "free-body-sweep-clearance",
];

#[test]
#[ignore]
fn budgets() {
    let o = SolveOptions::default();

    // Single pose solve, warm-started from the previous pose (the drag/step case).
    let (m, v) = fixture("four-bar-crank-rocker");
    let mut q: Vec<f64> = serde_json::from_value(v["cases"][0]["expected"][0]["q"].clone()).unwrap();
    let n = 10_000;
    let t0 = Instant::now();
    for k in 0..n {
        let u = (k as f64) * 0.01;
        q = solve_pose(&m, &[u], &q, &o).unwrap().q;
    }
    let single = t0.elapsed().as_secs_f64() * 1e3 / n as f64;
    println!("four-bar single solve (warm): {single:.4} ms  (budget 0.5 ms)");

    // 360-sample cycle for every fixture over its own case range.
    let mut worst = 0.0_f64;
    for name in NAMES {
        let (m, v) = fixture(name);
        let c = &v["cases"][0];
        let ins: Vec<f64> = c["inputs"]
            .as_array()
            .unwrap()
            .iter()
            .map(|x| x[0].as_f64().unwrap())
            .collect();
        let (a, b) = (ins[0], ins[ins.len() - 1]);
        let inputs: Vec<f64> = (0..360).map(|k| a + (b - a) * k as f64 / 359.0).collect();
        let start: Vec<f64> = serde_json::from_value(c["start"].clone()).unwrap();
        let spec = SampleSpec {
            inputs,
            input_rates: Some(vec![1.0; 360]),
            input_accels: Some(vec![0.0; 360]),
            stop_on_limit: false,
        };
        let reps = 20;
        let t0 = Instant::now();
        let mut solved = 0;
        for _ in 0..reps {
            let r = sample(&m, &spec, &start, &o).unwrap();
            solved = r.codes.iter().filter(|&&c| c != 2).count();
        }
        let ms = t0.elapsed().as_secs_f64() * 1e3 / reps as f64;
        worst = worst.max(ms);
        println!("{name:28} 360 samples with velocities+accelerations: {ms:7.2} ms ({solved} solved)");
    }
    println!("worst 360-sample cycle: {worst:.2} ms  (budget 50 ms)");

    // Drag step: follow a pointer moving 1 mm per frame along a circle (four-bar coupler and gripper finger).
    for (name, body, point) in [
        ("four-bar-crank-rocker", "coupler", [0.06, 0.02]),
        ("compound-gripper", "finger-right", [0.008, 0.0]),
    ] {
        let (m, v) = fixture(name);
        let mut q: Vec<f64> = serde_json::from_value(v["cases"][0]["expected"][0]["q"].clone()).unwrap();
        let bi = m.body_ids().iter().position(|b| b == body).unwrap();
        let p0 = world_point(q[3 * bi], q[3 * bi + 1], q[3 * bi + 2], point);
        let frames = 2000;
        let mut worst_frame = 0.0_f64;
        let t0 = Instant::now();
        for k in 0..frames {
            let a = k as f64 * 0.05;
            let target = [p0[0] + 0.01 * (a.cos() - 1.0), p0[1] + 0.01 * a.sin()];
            let f0 = Instant::now();
            q = drag_solve(
                &m,
                &q,
                &DragTarget {
                    body: body.into(),
                    point,
                    target,
                },
                &o,
            )
            .unwrap()
            .q;
            worst_frame = worst_frame.max(f0.elapsed().as_secs_f64() * 1e3);
        }
        let ms = t0.elapsed().as_secs_f64() * 1e3 / frames as f64;
        println!("drag step {name}/{body}: mean {ms:.3} ms, worst {worst_frame:.3} ms  (budget 4 ms)");
    }
}
