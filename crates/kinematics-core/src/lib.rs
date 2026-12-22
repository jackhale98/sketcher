//! Planar kinematics core for the Mechanical Sketchbook.
//!
//! Absolute-coordinate formulation (plan §9.1): each moving body has `(x, y, theta)`;
//! joints and drivers contribute equations `Φ(q, u) = 0`. This crate has no browser,
//! UI or platform dependencies (plan §7.2).
//!
//! Scope (M3, path joint ADR-013): revolute, prismatic, fixed, pin-in-slot, gear and path joints; angle and
//! displacement drivers; position solve with full status and range-limit checks; velocity
//! and acceleration analysis; sampling with branch continuity; drag solving; DOF report;
//! clearance between body geometries.

pub mod clearance;
pub mod constraints;
pub mod drag;
pub mod error;
pub mod model;
pub mod path;
mod rope;
pub mod sample;
pub mod solver;
mod tolerances;

pub use clearance::{CURVE_TOLERANCE, ClearanceResult, clearance};
pub use drag::{DragResult, DragTarget, drag_solve, driver_inputs};
pub use error::SolverError;
pub use model::{
    BodyDef, BodyIdx, CompiledModel, DriverCoordinate, DriverDef, DrumRef, FixedDef, GearDef, GearMesh, Geom,
    GroundDef, JointDef, PathOrientation, PinInSlotDef, PinOnPathDef, Pose2, PrismaticDef, RackPinionDef, RangeLimit,
    RevoluteDef, RopeDef, RopeElementDef, RopeSide, SolverModel,
};
pub use path::{Path, PathDef, PathEval, PathSeg};
pub use sample::{SAMPLE_LIMIT, SAMPLE_UNSOLVED, SAMPLE_VALID, SampleResult, SampleSpec, sample};
pub use solver::{
    BranchEvent, DofReport, LimitViolation, PoseResult, RateResult, SolveOptions, SolveStatus, accelerations, dof,
    solve_pose, velocities,
};
