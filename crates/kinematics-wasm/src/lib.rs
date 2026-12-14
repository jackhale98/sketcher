//! WASM boundary for the kinematics core. See docs/architecture/solver-api.md.
//!
//! The model is loaded once into a `Solver` (held by the worker as a handle). Bulk numeric
//! data crosses as `Float64Array`; small status objects cross as JSON strings.

use kinematics_core::{
    CompiledModel, DragTarget, SampleSpec, SolveOptions, SolverModel, constraints::eval_joint_coords,
};
use wasm_bindgen::prelude::*;

/// Version of the solver crate, for the app's About/diagnostics view.
#[wasm_bindgen(js_name = solverVersion)]
pub fn solver_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

#[wasm_bindgen]
pub struct Solver {
    model: CompiledModel,
    opts: SolveOptions,
}

#[wasm_bindgen]
pub struct PoseOutput {
    q: Vec<f64>,
    status_json: String,
}

#[wasm_bindgen]
impl PoseOutput {
    /// Solved coordinates, layout `[x_1, y_1, θ_1, …]` in `bodyIds()` order.
    #[wasm_bindgen(getter)]
    pub fn q(&self) -> Vec<f64> {
        self.q.clone()
    }

    /// `SolveStatus` serialised as JSON (camelCase keys).
    #[wasm_bindgen(getter, js_name = statusJson)]
    pub fn status_json(&self) -> String {
        self.status_json.clone()
    }
}

/// Result of `velocities` / `accelerations`.
#[wasm_bindgen]
pub struct RateOutput {
    rates: Vec<f64>,
    status_json: String,
}

#[wasm_bindgen]
impl RateOutput {
    #[wasm_bindgen(getter)]
    pub fn rates(&self) -> Vec<f64> {
        self.rates.clone()
    }
    #[wasm_bindgen(getter, js_name = statusJson)]
    pub fn status_json(&self) -> String {
        self.status_json.clone()
    }
}

/// Result of `sample`: series are row-major `steps × nCoords`.
#[wasm_bindgen]
pub struct SampleOutput {
    q: Vec<f64>,
    qd: Option<Vec<f64>>,
    qdd: Option<Vec<f64>>,
    codes: Vec<u8>,
    stopped_at: i32,
    status_json: String,
}

#[wasm_bindgen]
impl SampleOutput {
    #[wasm_bindgen(getter)]
    pub fn q(&self) -> Vec<f64> {
        self.q.clone()
    }
    #[wasm_bindgen(getter)]
    pub fn qd(&self) -> Option<Vec<f64>> {
        self.qd.clone()
    }
    #[wasm_bindgen(getter)]
    pub fn qdd(&self) -> Option<Vec<f64>> {
        self.qdd.clone()
    }
    /// One code per sample: 0 valid, 1 range limit violated, 2 not solved.
    #[wasm_bindgen(getter)]
    pub fn codes(&self) -> Vec<u8> {
        self.codes.clone()
    }
    /// First unsolved sample, or −1 when every sample was solved.
    #[wasm_bindgen(getter, js_name = stoppedAt)]
    pub fn stopped_at(&self) -> i32 {
        self.stopped_at
    }
    #[wasm_bindgen(getter, js_name = statusJson)]
    pub fn status_json(&self) -> String {
        self.status_json.clone()
    }
}

/// Result of `dragSolve`.
#[wasm_bindgen]
pub struct DragOutput {
    q: Vec<f64>,
    inputs: Vec<f64>,
    reached: bool,
    settled: bool,
    distance: f64,
    status_json: String,
}

#[wasm_bindgen]
impl DragOutput {
    #[wasm_bindgen(getter)]
    pub fn q(&self) -> Vec<f64> {
        self.q.clone()
    }
    /// Driver coordinates at the result (drivers are released while dragging).
    #[wasm_bindgen(getter)]
    pub fn inputs(&self) -> Vec<f64> {
        self.inputs.clone()
    }
    #[wasm_bindgen(getter)]
    pub fn reached(&self) -> bool {
        self.reached
    }
    /// Nothing more to do for this target (reached, or as close as it can get). When false the
    /// per-call work cap was hit: call again with the same target to continue.
    #[wasm_bindgen(getter)]
    pub fn settled(&self) -> bool {
        self.settled
    }
    /// Remaining distance to the target (m).
    #[wasm_bindgen(getter)]
    pub fn distance(&self) -> f64 {
        self.distance
    }
    #[wasm_bindgen(getter, js_name = statusJson)]
    pub fn status_json(&self) -> String {
        self.status_json.clone()
    }
}

fn js_err(e: impl std::fmt::Display) -> JsError {
    JsError::new(&e.to_string())
}

fn status(s: &kinematics_core::SolveStatus) -> Result<String, JsError> {
    serde_json::to_string(s).map_err(js_err)
}

#[wasm_bindgen]
impl Solver {
    /// Parse and validate a `SolverModel` JSON document.
    #[wasm_bindgen(constructor)]
    pub fn new(model_json: &str) -> Result<Solver, JsError> {
        let model = SolverModel::from_json(model_json).map_err(js_err)?;
        let model = CompiledModel::compile(&model).map_err(js_err)?;
        Ok(Solver {
            model,
            opts: SolveOptions::default(),
        })
    }

    #[wasm_bindgen(js_name = bodyIds)]
    pub fn body_ids(&self) -> Vec<String> {
        self.model.body_ids().to_vec()
    }

    /// Joint ids in model order (the order of `jointCoords`).
    #[wasm_bindgen(js_name = jointIds)]
    pub fn joint_ids(&self) -> Vec<String> {
        self.model.joint_ids().into_iter().map(String::from).collect()
    }

    #[wasm_bindgen(js_name = nCoords)]
    pub fn n_coords(&self) -> usize {
        self.model.n_coords()
    }

    #[wasm_bindgen(js_name = nInputs)]
    pub fn n_inputs(&self) -> usize {
        self.model.n_inputs()
    }

    #[wasm_bindgen(js_name = initialPose)]
    pub fn initial_pose(&self) -> Vec<f64> {
        self.model.initial_q().to_vec()
    }

    /// Solve the position problem. `inputs` has one value per driver (driver order);
    /// `guess` has `nCoords()` values.
    #[wasm_bindgen(js_name = solvePose)]
    pub fn solve_pose(&self, inputs: &[f64], guess: &[f64]) -> Result<PoseOutput, JsError> {
        let r = kinematics_core::solve_pose(&self.model, inputs, guess, &self.opts).map_err(js_err)?;
        Ok(PoseOutput {
            status_json: status(&r.status)?,
            q: r.q,
        })
    }

    /// `DofReport` as JSON at pose `q`.
    pub fn dof(&self, q: &[f64]) -> Result<String, JsError> {
        let r = kinematics_core::dof(&self.model, q, &self.opts).map_err(js_err)?;
        serde_json::to_string(&r).map_err(js_err)
    }

    /// Joint coordinates at `q` in `jointIds()` order (`NaN` for fixed and gear joints).
    #[wasm_bindgen(js_name = jointCoords)]
    pub fn joint_coords(&self, q: &[f64]) -> Result<Vec<f64>, JsError> {
        if q.len() != self.model.n_coords() {
            return Err(js_err(format!(
                "pose has length {}, expected {}",
                q.len(),
                self.model.n_coords()
            )));
        }
        Ok(eval_joint_coords(&self.model, q))
    }

    /// `dq/ds` for input rates `ud` (one per driver).
    pub fn velocities(&self, q: &[f64], ud: &[f64]) -> Result<RateOutput, JsError> {
        let r = kinematics_core::velocities(&self.model, q, ud, &self.opts).map_err(js_err)?;
        Ok(RateOutput {
            status_json: status(&r.status)?,
            rates: r.rates,
        })
    }

    /// `d²q/ds²` given `qd = dq/ds` and input second derivatives `udd`.
    pub fn accelerations(&self, q: &[f64], qd: &[f64], udd: &[f64]) -> Result<RateOutput, JsError> {
        let r = kinematics_core::accelerations(&self.model, q, qd, udd, &self.opts).map_err(js_err)?;
        Ok(RateOutput {
            status_json: status(&r.status)?,
            rates: r.rates,
        })
    }

    /// Sample along `inputs` (`steps × nInputs`) from `start`. Optional input rates and
    /// accelerations (same shape) add velocity and acceleration series.
    pub fn sample(
        &self,
        inputs: Vec<f64>,
        start: &[f64],
        input_rates: Option<Vec<f64>>,
        input_accels: Option<Vec<f64>>,
        stop_on_limit: bool,
    ) -> Result<SampleOutput, JsError> {
        let spec = SampleSpec {
            inputs,
            input_rates,
            input_accels,
            stop_on_limit,
        };
        let r = kinematics_core::sample(&self.model, &spec, start, &self.opts).map_err(js_err)?;
        Ok(SampleOutput {
            status_json: status(&r.status)?,
            stopped_at: r.stopped_at.map_or(-1, |k| k as i32),
            q: r.q,
            qd: r.qd,
            qdd: r.qdd,
            codes: r.codes,
        })
    }

    /// Move `point` (local to `body`) toward `target` from pose `current`, keeping the joints.
    #[wasm_bindgen(js_name = dragSolve)]
    pub fn drag_solve(
        &self,
        current: &[f64],
        body: &str,
        px: f64,
        py: f64,
        tx: f64,
        ty: f64,
    ) -> Result<DragOutput, JsError> {
        let d = DragTarget {
            body: body.to_string(),
            point: [px, py],
            target: [tx, ty],
        };
        let r = kinematics_core::drag_solve(&self.model, current, &d, &self.opts).map_err(js_err)?;
        Ok(DragOutput {
            status_json: status(&r.status)?,
            q: r.q,
            inputs: r.inputs,
            reached: r.reached,
            settled: r.settled,
            distance: r.distance,
        })
    }

    /// Clearance between two bodies' geometry at `q` as JSON
    /// `{distance, overlap, a: [x, y], b: [x, y], tolerance}`, or `undefined` if either has none.
    pub fn clearance(&self, q: &[f64], body_a: &str, body_b: &str) -> Result<Option<String>, JsError> {
        let r = kinematics_core::clearance(&self.model, q, body_a, body_b).map_err(js_err)?;
        Ok(r.map(|c| {
            serde_json::json!({
                "distance": c.distance,
                "overlap": c.overlap,
                "a": c.a,
                "b": c.b,
                "tolerance": c.tolerance,
            })
            .to_string()
        }))
    }
}
