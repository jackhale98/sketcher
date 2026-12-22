//! Solver model: the compact, solver-facing description of a mechanism.
//!
//! This is *not* the project document. `app-core` derives a `SolverModel` from the
//! project document (see docs/architecture/solver-api.md). All values are SI in the
//! world frame (x right, y up, metres, radians, CCW positive).
//!
//! Layout of the coordinate vector `q`: for moving body `i` (in `bodies` order),
//! `q[3i] = x`, `q[3i+1] = y`, `q[3i+2] = theta`. Ground is not part of `q`. After all body
//! coordinates comes one path coordinate `s` (metres along the path) per path joint, in joint
//! order (ADR-013).
//!
//! Every joint and driver compiles to a small set of primitive equations (see
//! `constraints.rs`): coincident points, a relative angle, a point-on-line projection and a
//! gear ratio. There are no special paths for named mechanism types (plan §8.6).

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::f64::consts::TAU;

use crate::error::SolverError;
use crate::path::{Path, PathDef};
use crate::rope::{RopeTurns, Turns};
use crate::tolerances::{RUN_TOL, TOUCH_TOL};

/// Planar pose of a body frame in the world frame.
#[derive(Debug, Clone, Copy, PartialEq, Default, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Pose2 {
    pub x: f64,
    pub y: f64,
    pub theta: f64,
}

/// Body geometry in the body's local frame, used only for clearance (plan §9.9).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum Geom {
    Segment {
        a: [f64; 2],
        b: [f64; 2],
    },
    Circle {
        center: [f64; 2],
        radius: f64,
    },
    /// Counter-clockwise for positive `sweep`.
    Arc {
        center: [f64; 2],
        radius: f64,
        start: f64,
        sweep: f64,
    },
    Polyline {
        points: Vec<[f64; 2]>,
        #[serde(default)]
        closed: bool,
    },
}

/// The fixed ground body. Its pose is constant and not part of `q`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GroundDef {
    pub id: String,
    #[serde(default)]
    pub pose: Pose2,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub geometry: Vec<Geom>,
}

/// A moving rigid body. `pose` is the authored pose, used as the default initial guess.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BodyDef {
    pub id: String,
    pub pose: Pose2,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub geometry: Vec<Geom>,
}

/// One- or two-sided bound on a joint coordinate (radians or metres). Checked after every
/// solve and reported in the status; never added as an equation (plan §9.3).
#[derive(Debug, Clone, Copy, PartialEq, Default, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RangeLimit {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub min: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max: Option<f64>,
}

/// Revolute joint: a point fixed in body A coincides with a point fixed in body B.
/// Points are given in each body's local frame. Coordinate: angle `θ_B − θ_A`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RevoluteDef {
    pub id: String,
    pub body_a: String,
    pub body_b: String,
    pub point_a: [f64; 2],
    pub point_b: [f64; 2],
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub limits: Option<RangeLimit>,
}

/// Prismatic joint: `point_b` (on B) lies on the line through `point_a` (on A) with direction
/// `axis_angle` in A's frame, and `θ_B − θ_A = relative_angle`.
/// Coordinate: displacement of `point_b` from `point_a` along the axis.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PrismaticDef {
    pub id: String,
    pub body_a: String,
    pub body_b: String,
    pub point_a: [f64; 2],
    pub point_b: [f64; 2],
    pub axis_angle: f64,
    pub relative_angle: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub limits: Option<RangeLimit>,
}

/// Fixed joint: points coincide and `θ_B − θ_A = relative_angle`. No coordinate.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FixedDef {
    pub id: String,
    pub body_a: String,
    pub body_b: String,
    pub point_a: [f64; 2],
    pub point_b: [f64; 2],
    pub relative_angle: f64,
}

/// Pin-in-slot: `pin` (on B) lies on the line through `slot_start` and `slot_end` (on A).
/// The slot ends are range limits `[0, |slot_end − slot_start|]`, never equations.
/// Coordinate: displacement of the pin from `slot_start` along the slot.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PinInSlotDef {
    pub id: String,
    pub body_a: String,
    pub body_b: String,
    pub slot_start: [f64; 2],
    pub slot_end: [f64; 2],
    pub pin: [f64; 2],
    /// Extra limits on the coordinate, intersected with the slot ends.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub limits: Option<RangeLimit>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PathOrientation {
    /// `θ_B − θ_A = relative_angle`.
    Fixed,
    /// `θ_B − θ_A − φ(s) = relative_angle`, φ the path direction.
    Tangent,
    /// No angle equation: the pin turns freely in the path, like a pin in a slot (a curved
    /// slot or cam track). `relative_angle` is ignored.
    Free,
}

/// Path joint (ADR-013): `pin` (on B) lies on `path` (in A's frame) at distance `s` along it.
/// `s` is an extra solver coordinate. On an open path the ends are range limits `[0, L]`
/// (intersected with `limits`); a closed path wraps. Coordinate: `s`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PinOnPathDef {
    pub id: String,
    pub body_a: String,
    pub body_b: String,
    pub path: PathDef,
    pub pin: [f64; 2],
    pub orientation: PathOrientation,
    pub relative_angle: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub limits: Option<RangeLimit>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum GearMesh {
    External,
    Internal,
}

/// Fixed-axis gear pair: `r_A(θ_A − θ_A0) ± r_B(θ_B − θ_B0) = 0` (plus for an external mesh,
/// minus for internal), with angles measured from the ground frame. MVP: both gear bodies
/// must be pinned to ground by revolutes.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GearDef {
    pub id: String,
    pub body_a: String,
    pub body_b: String,
    pub radius_a: f64,
    pub radius_b: f64,
    pub mesh: GearMesh,
    pub theta_a0: f64,
    pub theta_b0: f64,
}

/// Rack and pinion (ADR-014): the pinion (body A) turning by `Δθ` moves the rack (body B) by
/// `r·Δθ` along the ground-frame direction `axis_angle`:
/// `r(θ_A − θ_A0) − u·(r_B − r_B0) = 0`, `u = R(θ_g)(cos α, sin α)`; angles, `α` and `r_B0` are
/// in the ground frame.
/// MVP: the pinion is pinned to ground and the rack slides on ground without turning.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RackPinionDef {
    pub id: String,
    pub body_a: String,
    pub body_b: String,
    pub radius: f64,
    pub axis_angle: f64,
    pub theta_a0: f64,
    pub origin_b0: [f64; 2],
}

/// Which way a rope passes a pulley: counter-clockwise (the pulley's centre on the rope's left
/// as it travels from the start) or clockwise.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum RopeSide {
    #[default]
    Ccw,
    Cw,
}

/// A rope end wound on a drum: the drum body's angle and the rope's direction at authoring,
/// both in the ground frame. Turning the drum winds rope on or off.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DrumRef {
    pub theta0: f64,
    pub phi0: f64,
}

/// One stop on a rope's route, in order from the start: a circle of `radius` (0 for an anchor
/// point or eyelet) centred at `center` in `body`'s frame, passed on `side`. Only an end may
/// be a drum.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RopeElementDef {
    pub body: String,
    pub center: [f64; 2],
    #[serde(default)]
    pub radius: f64,
    #[serde(default)]
    pub side: RopeSide,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub drum: Option<DrumRef>,
}

/// Rope (always taut, frictionless pulleys): its length along the route stays `length`:
/// `Σ straight runs + Σ r·wrap on pulleys + Σ drum terms − length = 0` (see constraints.rs).
/// Removes one degree of freedom; it has no coordinate of its own.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RopeDef {
    pub id: String,
    pub elements: Vec<RopeElementDef>,
    pub length: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum JointDef {
    Revolute(RevoluteDef),
    Prismatic(PrismaticDef),
    Fixed(FixedDef),
    PinInSlot(PinInSlotDef),
    Gear(GearDef),
    PinOnPath(PinOnPathDef),
    RackPinion(RackPinionDef),
    Rope(RopeDef),
}

impl JointDef {
    pub fn id(&self) -> &str {
        match self {
            JointDef::Revolute(j) => &j.id,
            JointDef::Prismatic(j) => &j.id,
            JointDef::Fixed(j) => &j.id,
            JointDef::PinInSlot(j) => &j.id,
            JointDef::Gear(j) => &j.id,
            JointDef::PinOnPath(j) => &j.id,
            JointDef::RackPinion(j) => &j.id,
            JointDef::Rope(j) => &j.id,
        }
    }

    /// The two bodies a two-body joint joins; a rope's first and last stops (checked apart).
    fn bodies(&self) -> (&str, &str) {
        match self {
            JointDef::Revolute(j) => (&j.body_a, &j.body_b),
            JointDef::Prismatic(j) => (&j.body_a, &j.body_b),
            JointDef::Fixed(j) => (&j.body_a, &j.body_b),
            JointDef::PinInSlot(j) => (&j.body_a, &j.body_b),
            JointDef::Gear(j) => (&j.body_a, &j.body_b),
            JointDef::PinOnPath(j) => (&j.body_a, &j.body_b),
            JointDef::RackPinion(j) => (&j.body_a, &j.body_b),
            JointDef::Rope(j) => (
                j.elements.first().map_or("", |e| e.body.as_str()),
                j.elements.last().map_or("", |e| e.body.as_str()),
            ),
        }
    }
}

/// Which joint coordinate a driver prescribes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum DriverCoordinate {
    /// Relative rotation `θ_B − θ_A` of a revolute joint.
    Angle,
    /// Displacement along a prismatic axis or a slot.
    Displacement,
}

/// A driver prescribes one joint coordinate to equal one entry of the input vector.
/// The driver law (input parameter `s` -> coordinate value) is evaluated by the caller;
/// the solver receives coordinate values directly, one per driver, in `drivers` order.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DriverDef {
    pub id: String,
    pub joint_id: String,
    pub coordinate: DriverCoordinate,
}

/// The complete solver-facing model.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SolverModel {
    pub ground: GroundDef,
    pub bodies: Vec<BodyDef>,
    pub joints: Vec<JointDef>,
    #[serde(default)]
    pub drivers: Vec<DriverDef>,
    /// Characteristic length in metres used to scale tolerances. If absent it is
    /// derived from the model geometry.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub characteristic_length: Option<f64>,
}

impl SolverModel {
    pub fn from_json(json: &str) -> Result<Self, SolverError> {
        serde_json::from_str(json).map_err(|e| SolverError::InvalidModel(e.to_string()))
    }
}

/// Reference to a body: ground or a moving body index.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BodyIdx {
    Ground,
    Moving(usize),
}

/// Right-hand side of a one-row equation: a constant or the k-th input.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) enum Rhs {
    Const(f64),
    Input(usize),
}

/// Primitive equations. See constraints.rs for residuals and derivatives.
#[derive(Debug, Clone)]
pub(crate) enum CConstraint {
    /// `P_A − P_B = 0` (2 rows).
    Coincident {
        a: BodyIdx,
        b: BodyIdx,
        pa: [f64; 2],
        pb: [f64; 2],
    },
    /// `θ_B − θ_A − rhs = 0`.
    RelAngle { a: BodyIdx, b: BodyIdx, rhs: Rhs },
    /// `(R(θ_A) w) · (P_B − P_A) − rhs = 0`, `w` a unit vector in A's frame.
    LineProj {
        a: BodyIdx,
        b: BodyIdx,
        pa: [f64; 2],
        w: [f64; 2],
        pb: [f64; 2],
        rhs: Rhs,
    },
    /// `r_A + R(θ_A) c(s) − (r_B + R(θ_B) p_B) = 0` (2 rows), `s = q[col]`.
    PathPoint {
        a: BodyIdx,
        b: BodyIdx,
        path: usize,
        col: usize,
        pb: [f64; 2],
    },
    /// `θ_B − θ_A − φ(s) − c = 0`, `s = q[col]`.
    PathAngle {
        a: BodyIdx,
        b: BodyIdx,
        path: usize,
        col: usize,
        c: f64,
    },
    /// `q[col] − rhs = 0` (drives a path coordinate).
    CoordEq { col: usize, rhs: Rhs },
    /// `r(θ_A − θ_g − θ_A0) − u·(r_B − r_B0) = 0` (rack and pinion; `u`, `r_B0` in world terms).
    Rack {
        a: BodyIdx,
        b: BodyIdx,
        r: f64,
        u: [f64; 2],
        ta0: f64,
        o0: [f64; 2],
    },
    /// Rope length (constraints.rs); the rope's data is `model.ropes[rope]`.
    Rope { rope: usize },
    /// `r_A(θ_A − θ_A0) + sign·r_B(θ_B − θ_B0) = 0`.
    Gear {
        a: BodyIdx,
        b: BodyIdx,
        ra: f64,
        rb: f64,
        sign: f64,
        ta0: f64,
        tb0: f64,
    },
}

/// What a residual row measures, used for scaling and diagnostics.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum RowKind {
    Length,
    Angle,
}

#[derive(Debug, Clone)]
pub(crate) struct ConstraintEntry {
    pub c: CConstraint,
    pub first_row: usize,
}

/// A joint's scalar coordinate, used for limits and drivers.
#[derive(Debug, Clone, Copy)]
pub(crate) enum JointCoord {
    Angle {
        a: BodyIdx,
        b: BodyIdx,
    },
    Displacement {
        a: BodyIdx,
        b: BodyIdx,
        pa: [f64; 2],
        e: [f64; 2],
        pb: [f64; 2],
    },
    /// A path joint's own coordinate `q[col]`.
    Path {
        col: usize,
    },
}

#[derive(Debug, Clone)]
pub(crate) struct CJoint {
    pub id: String,
    pub coord: Option<JointCoord>,
    pub min: Option<f64>,
    pub max: Option<f64>,
    /// Closed path with a range shorter than one lap: the lap length. The range is then a
    /// stretch of the track, the same on every lap (and across the seam).
    pub lap: Option<f64>,
}

/// A rope stop, resolved: `rho = ±radius` (+ counter-clockwise), `drum` the end's references
/// (ground frame) when it winds on its body.
#[derive(Debug, Clone)]
pub(crate) struct CRopeElem {
    pub body: BodyIdx,
    pub p: [f64; 2],
    pub r: f64,
    pub sigma: f64,
    pub drum: Option<DrumRef>,
}

/// A compiled rope: its stops, its length and its owner (index into `owner_ids`).
#[derive(Debug, Clone)]
pub(crate) struct CRope {
    pub elems: Vec<CRopeElem>,
    pub length: f64,
    pub owner: usize,
}

/// A validated model with ids resolved to indices. Construct with [`CompiledModel::compile`].
#[derive(Debug, Clone)]
pub struct CompiledModel {
    pub(crate) ground_pose: Pose2,
    pub(crate) body_ids: Vec<String>,
    pub(crate) body_index: HashMap<String, BodyIdx>,
    pub(crate) geometry: Vec<Vec<Geom>>,
    pub(crate) ground_geometry: Vec<Geom>,
    pub(crate) initial_q: Vec<f64>,
    pub(crate) constraints: Vec<ConstraintEntry>,
    pub(crate) owner_ids: Vec<String>,
    pub(crate) joints: Vec<CJoint>,
    /// Joint index driven by each driver, in driver order.
    pub(crate) driver_joint: Vec<usize>,
    pub(crate) row_kinds: Vec<RowKind>,
    pub(crate) row_owner: Vec<usize>,
    pub(crate) n_inputs: usize,
    /// Joint equations come first; driver rows are `n_joint_rows..n_rows`.
    pub(crate) n_joint_rows: usize,
    pub(crate) char_length: f64,
    /// Compiled paths, indexed by the path primitives.
    pub(crate) paths: Vec<Path>,
    /// `3 × moving bodies`: path coordinates start here.
    pub(crate) n_body_coords: usize,
    /// A path has a corner: the Jacobian jumps there, so a reused factorisation cannot
    /// correct across it (drag falls back to Newton; see drag.rs).
    pub(crate) has_corners: bool,
    /// `(q column, path index)` of each path joint.
    pub(crate) path_cols: Vec<(usize, usize)>,
    /// Ropes, indexed by `CConstraint::Rope`.
    pub(crate) ropes: Vec<CRope>,
    /// How far each rope is turned round its stops at the authored poses (see rope.rs).
    pub(crate) rope_turns: RopeTurns,
}

fn finite2(p: [f64; 2]) -> bool {
    p[0].is_finite() && p[1].is_finite()
}

fn finite_pose(p: &Pose2) -> bool {
    p.x.is_finite() && p.y.is_finite() && p.theta.is_finite()
}

fn norm2(p: [f64; 2]) -> f64 {
    p[0].hypot(p[1])
}

fn geom_ok(g: &Geom) -> bool {
    match g {
        Geom::Segment { a, b } => finite2(*a) && finite2(*b),
        Geom::Circle { center, radius } => finite2(*center) && radius.is_finite() && *radius > 0.0,
        Geom::Arc {
            center,
            radius,
            start,
            sweep,
        } => finite2(*center) && radius.is_finite() && *radius > 0.0 && start.is_finite() && sweep.is_finite(),
        Geom::Polyline { points, .. } => !points.is_empty() && points.iter().all(|p| finite2(*p)),
    }
}

fn limits_of(l: Option<RangeLimit>, id: &str) -> Result<(Option<f64>, Option<f64>), SolverError> {
    let Some(l) = l else { return Ok((None, None)) };
    if l.min.is_some_and(|v| !v.is_finite()) || l.max.is_some_and(|v| !v.is_finite()) {
        return Err(SolverError::InvalidModel(format!(
            "joint '{id}' has a non-finite limit"
        )));
    }
    if let (Some(a), Some(b)) = (l.min, l.max)
        && a > b
    {
        return Err(SolverError::InvalidModel(format!(
            "joint '{id}' has min limit above max"
        )));
    }
    Ok((l.min, l.max))
}

struct Builder {
    constraints: Vec<ConstraintEntry>,
    row_kinds: Vec<RowKind>,
    row_owner: Vec<usize>,
}

impl Builder {
    fn push(&mut self, owner: usize, c: CConstraint) {
        let first_row = self.row_kinds.len();
        let kinds: &[RowKind] = match &c {
            CConstraint::Coincident { .. } | CConstraint::PathPoint { .. } => &[RowKind::Length, RowKind::Length],
            CConstraint::RelAngle { .. } | CConstraint::PathAngle { .. } => &[RowKind::Angle],
            CConstraint::LineProj { .. }
            | CConstraint::Gear { .. }
            | CConstraint::Rack { .. }
            | CConstraint::Rope { .. }
            | CConstraint::CoordEq { .. } => &[RowKind::Length],
        };
        for k in kinds {
            self.row_kinds.push(*k);
            self.row_owner.push(owner);
        }
        self.constraints.push(ConstraintEntry { c, first_row });
    }
}

impl CompiledModel {
    pub fn compile(model: &SolverModel) -> Result<Self, SolverError> {
        let invalid = |m: String| Err(SolverError::InvalidModel(m));

        if !finite_pose(&model.ground.pose) {
            return invalid("ground pose contains a non-finite value".into());
        }
        if !model.ground.geometry.iter().all(geom_ok) {
            return invalid("ground has invalid geometry".into());
        }

        let mut index: HashMap<String, BodyIdx> = HashMap::new();
        index.insert(model.ground.id.clone(), BodyIdx::Ground);
        let mut body_ids = Vec::with_capacity(model.bodies.len());
        let mut initial_q = Vec::with_capacity(model.bodies.len() * 3);
        let mut geometry = Vec::with_capacity(model.bodies.len());
        for (i, b) in model.bodies.iter().enumerate() {
            if index.insert(b.id.clone(), BodyIdx::Moving(i)).is_some() {
                return invalid(format!("duplicate body id '{}'", b.id));
            }
            if !finite_pose(&b.pose) {
                return invalid(format!("body '{}' pose contains a non-finite value", b.id));
            }
            if !b.geometry.iter().all(geom_ok) {
                return invalid(format!("body '{}' has invalid geometry", b.id));
            }
            body_ids.push(b.id.clone());
            geometry.push(b.geometry.clone());
            initial_q.extend_from_slice(&[b.pose.x, b.pose.y, b.pose.theta]);
        }

        let resolve = |id: &str, ctx: &str| -> Result<BodyIdx, SolverError> {
            index
                .get(id)
                .copied()
                .ok_or_else(|| SolverError::InvalidModel(format!("{ctx} references unknown body '{id}'")))
        };

        let mut seen_ids: HashMap<&str, ()> = HashMap::new();
        let mut joint_index: HashMap<&str, usize> = HashMap::new();
        let mut owner_ids: Vec<String> = Vec::new();
        let mut joints: Vec<CJoint> = Vec::new();
        let mut b = Builder {
            constraints: Vec::new(),
            row_kinds: Vec::new(),
            row_owner: Vec::new(),
        };
        let mut extent: f64 = 0.0;
        let mut gears: Vec<(String, BodyIdx, BodyIdx)> = Vec::new();
        let mut racks: Vec<(String, BodyIdx, BodyIdx)> = Vec::new();
        let n_body_coords = initial_q.len();
        let mut paths: Vec<Path> = Vec::new();
        let mut path_cols: Vec<(usize, usize)> = Vec::new();
        let mut ropes: Vec<CRope> = Vec::new();
        let mut rope_turns = RopeTurns::default();
        let pose_by = |bi: BodyIdx| -> Pose2 {
            match bi {
                BodyIdx::Ground => model.ground.pose,
                BodyIdx::Moving(i) => model.bodies[i].pose,
            }
        };

        for j in &model.joints {
            let id = j.id();
            if seen_ids.insert(id, ()).is_some() {
                return invalid(format!("duplicate joint/driver id '{id}'"));
            }
            let ctx = format!("joint '{id}'");
            let (ba, bb) = j.bodies();
            let a = resolve(ba, &ctx)?;
            let bi = resolve(bb, &ctx)?;
            if a == bi && !matches!(j, JointDef::Rope(_)) {
                return invalid(format!("joint '{id}' connects a body to itself"));
            }
            let owner = owner_ids.len();
            owner_ids.push(id.to_string());
            joint_index.insert(id, joints.len());
            let mut cj = CJoint {
                id: id.to_string(),
                coord: None,
                min: None,
                max: None,
                lap: None,
            };
            match j {
                JointDef::Revolute(r) => {
                    if !finite2(r.point_a) || !finite2(r.point_b) {
                        return invalid(format!("joint '{id}' has a non-finite point"));
                    }
                    extent = extent.max(norm2(r.point_a)).max(norm2(r.point_b));
                    b.push(
                        owner,
                        CConstraint::Coincident {
                            a,
                            b: bi,
                            pa: r.point_a,
                            pb: r.point_b,
                        },
                    );
                    cj.coord = Some(JointCoord::Angle { a, b: bi });
                    (cj.min, cj.max) = limits_of(r.limits, id)?;
                }
                JointDef::Prismatic(p) => {
                    if !finite2(p.point_a)
                        || !finite2(p.point_b)
                        || !p.axis_angle.is_finite()
                        || !p.relative_angle.is_finite()
                    {
                        return invalid(format!("joint '{id}' has a non-finite value"));
                    }
                    extent = extent.max(norm2(p.point_a)).max(norm2(p.point_b));
                    let (s, c) = p.axis_angle.sin_cos();
                    let e = [c, s];
                    let n = [-s, c];
                    b.push(
                        owner,
                        CConstraint::LineProj {
                            a,
                            b: bi,
                            pa: p.point_a,
                            w: n,
                            pb: p.point_b,
                            rhs: Rhs::Const(0.0),
                        },
                    );
                    b.push(
                        owner,
                        CConstraint::RelAngle {
                            a,
                            b: bi,
                            rhs: Rhs::Const(p.relative_angle),
                        },
                    );
                    cj.coord = Some(JointCoord::Displacement {
                        a,
                        b: bi,
                        pa: p.point_a,
                        e,
                        pb: p.point_b,
                    });
                    (cj.min, cj.max) = limits_of(p.limits, id)?;
                }
                JointDef::Fixed(f) => {
                    if !finite2(f.point_a) || !finite2(f.point_b) || !f.relative_angle.is_finite() {
                        return invalid(format!("joint '{id}' has a non-finite value"));
                    }
                    extent = extent.max(norm2(f.point_a)).max(norm2(f.point_b));
                    b.push(
                        owner,
                        CConstraint::Coincident {
                            a,
                            b: bi,
                            pa: f.point_a,
                            pb: f.point_b,
                        },
                    );
                    b.push(
                        owner,
                        CConstraint::RelAngle {
                            a,
                            b: bi,
                            rhs: Rhs::Const(f.relative_angle),
                        },
                    );
                }
                JointDef::PinInSlot(p) => {
                    if !finite2(p.slot_start) || !finite2(p.slot_end) || !finite2(p.pin) {
                        return invalid(format!("joint '{id}' has a non-finite point"));
                    }
                    let d = [p.slot_end[0] - p.slot_start[0], p.slot_end[1] - p.slot_start[1]];
                    let len = norm2(d);
                    if len <= 0.0 {
                        return invalid(format!("joint '{id}' has a zero-length slot"));
                    }
                    extent = extent.max(norm2(p.slot_start)).max(norm2(p.slot_end)).max(norm2(p.pin));
                    let e = [d[0] / len, d[1] / len];
                    let n = [-e[1], e[0]];
                    b.push(
                        owner,
                        CConstraint::LineProj {
                            a,
                            b: bi,
                            pa: p.slot_start,
                            w: n,
                            pb: p.pin,
                            rhs: Rhs::Const(0.0),
                        },
                    );
                    cj.coord = Some(JointCoord::Displacement {
                        a,
                        b: bi,
                        pa: p.slot_start,
                        e,
                        pb: p.pin,
                    });
                    let (lo, hi) = limits_of(p.limits, id)?;
                    cj.min = Some(lo.map_or(0.0, |v| v.max(0.0)));
                    cj.max = Some(hi.map_or(len, |v| v.min(len)));
                }
                JointDef::Gear(g) => {
                    let vals = [g.radius_a, g.radius_b, g.theta_a0, g.theta_b0];
                    if vals.iter().any(|v| !v.is_finite()) || g.radius_a <= 0.0 || g.radius_b <= 0.0 {
                        return invalid(format!(
                            "joint '{id}' needs positive finite radii and finite reference angles"
                        ));
                    }
                    extent = extent.max(g.radius_a).max(g.radius_b);
                    let sign = match g.mesh {
                        GearMesh::External => 1.0,
                        GearMesh::Internal => -1.0,
                    };
                    b.push(
                        owner,
                        CConstraint::Gear {
                            a,
                            b: bi,
                            ra: g.radius_a,
                            rb: g.radius_b,
                            sign,
                            ta0: g.theta_a0,
                            tb0: g.theta_b0,
                        },
                    );
                    gears.push((id.to_string(), a, bi));
                }
                JointDef::RackPinion(g) => {
                    let vals = [g.radius, g.axis_angle, g.theta_a0, g.origin_b0[0], g.origin_b0[1]];
                    if vals.iter().any(|v| !v.is_finite()) || g.radius <= 0.0 {
                        return invalid(format!(
                            "joint '{id}' needs a positive finite radius and finite reference values"
                        ));
                    }
                    extent = extent.max(g.radius);
                    // Direction and reference point are given in the ground frame.
                    let gp = model.ground.pose;
                    let tg = gp.theta;
                    let al = g.axis_angle + tg;
                    let (c, sn) = (tg.cos(), tg.sin());
                    let o0 = [
                        gp.x + c * g.origin_b0[0] - sn * g.origin_b0[1],
                        gp.y + sn * g.origin_b0[0] + c * g.origin_b0[1],
                    ];
                    b.push(
                        owner,
                        CConstraint::Rack {
                            a,
                            b: bi,
                            r: g.radius,
                            u: [al.cos(), al.sin()],
                            ta0: g.theta_a0,
                            o0,
                        },
                    );
                    racks.push((id.to_string(), a, bi));
                }
                JointDef::Rope(r) => {
                    let n = r.elements.len();
                    if n < 2 {
                        return invalid(format!("rope '{id}' needs at least two stops"));
                    }
                    if !r.length.is_finite() || r.length <= 0.0 {
                        return invalid(format!("rope '{id}' needs a positive finite length"));
                    }
                    let mut elems = Vec::with_capacity(n);
                    for (k, e) in r.elements.iter().enumerate() {
                        let body = resolve(&e.body, &ctx)?;
                        if !finite2(e.center) || !e.radius.is_finite() || e.radius < 0.0 {
                            return invalid(format!("rope '{id}' stop {k} has an invalid centre or radius"));
                        }
                        if let Some(d) = e.drum {
                            if k != 0 && k != n - 1 {
                                return invalid(format!("rope '{id}': only an end can wind on a drum"));
                            }
                            if e.radius <= 0.0 || !d.theta0.is_finite() || !d.phi0.is_finite() {
                                return invalid(format!(
                                    "rope '{id}': a drum needs a positive radius and finite references"
                                ));
                            }
                        }
                        extent = extent.max(norm2(e.center) + e.radius);
                        elems.push(CRopeElem {
                            body,
                            p: e.center,
                            r: e.radius,
                            sigma: if e.side == RopeSide::Cw { -1.0 } else { 1.0 },
                            drum: e.drum,
                        });
                    }
                    // Straight runs need the stops apart; wrap angles at authoring seed the tracking.
                    let centres: Vec<[f64; 2]> = elems
                        .iter()
                        .map(|e| {
                            let p = pose_by(e.body);
                            crate::constraints::world_point(p.x, p.y, p.theta, e.p)
                        })
                        .collect();
                    let mut phis = Vec::with_capacity(n - 1);
                    for s in 0..n - 1 {
                        let (e0, e1) = (&elems[s], &elems[s + 1]);
                        let d = [centres[s + 1][0] - centres[s][0], centres[s + 1][1] - centres[s][1]];
                        let dd = norm2(d);
                        let delta = e1.sigma * e1.r - e0.sigma * e0.r;
                        if dd <= delta.abs() + RUN_TOL {
                            return invalid(format!(
                                "rope '{id}': stops {} and {} are too close for a straight run between them",
                                s + 1,
                                s + 2
                            ));
                        }
                        phis.push(d[1].atan2(d[0]) - (delta / dd).asin());
                    }
                    let mut wrap = vec![0.0; n];
                    for k in 1..n - 1 {
                        if elems[k].r > 0.0 {
                            let w = (elems[k].sigma * (phis[k] - phis[k - 1])).rem_euclid(TAU);
                            // A rope running straight past the pulley: not a whole turn round it.
                            wrap[k] = if TAU - w < TOUCH_TOL { w - TAU } else { w };
                        }
                    }
                    rope_turns.0.push(Turns {
                        wrap,
                        start: 0.0,
                        end: 0.0,
                    });
                    b.push(owner, CConstraint::Rope { rope: ropes.len() });
                    ropes.push(CRope {
                        elems,
                        length: r.length,
                        owner,
                    });
                }
                JointDef::PinOnPath(p) => {
                    if !finite2(p.pin) || !p.relative_angle.is_finite() {
                        return invalid(format!("joint '{id}' has a non-finite value"));
                    }
                    let path =
                        Path::compile(&p.path).map_err(|m| SolverError::InvalidModel(format!("joint '{id}': {m}")))?;
                    if p.orientation == PathOrientation::Tangent
                        && path.max_corner() > crate::path::TANGENT_CORNER_LIMIT
                    {
                        return invalid(format!(
                            "joint '{id}': the path has a sharp corner ({:.0}°); following its direction needs a smooth path (use fixed orientation, or round the corner)",
                            path.max_corner().to_degrees()
                        ));
                    }
                    extent = extent.max(path.extent()).max(norm2(p.pin));
                    // Initial s: the pin's authored position projected onto the path.
                    let (pa_, pb_) = (pose_by(a), pose_by(bi));
                    let w = crate::constraints::world_point(pb_.x, pb_.y, pb_.theta, p.pin);
                    let (sa, ca) = pa_.theta.sin_cos();
                    let (dx, dy) = (w[0] - pa_.x, w[1] - pa_.y);
                    let local = [ca * dx + sa * dy, -sa * dx + ca * dy];
                    let col = initial_q.len();
                    initial_q.push(path.closest(local));
                    let pi = paths.len();
                    path_cols.push((col, pi));
                    b.push(
                        owner,
                        CConstraint::PathPoint {
                            a,
                            b: bi,
                            path: pi,
                            col,
                            pb: p.pin,
                        },
                    );
                    match p.orientation {
                        PathOrientation::Fixed => b.push(
                            owner,
                            CConstraint::RelAngle {
                                a,
                                b: bi,
                                rhs: Rhs::Const(p.relative_angle),
                            },
                        ),
                        PathOrientation::Tangent => b.push(
                            owner,
                            CConstraint::PathAngle {
                                a,
                                b: bi,
                                path: pi,
                                col,
                                c: p.relative_angle,
                            },
                        ),
                        PathOrientation::Free => {}
                    }
                    cj.coord = Some(JointCoord::Path { col });
                    let (lo, hi) = limits_of(p.limits, id)?;
                    if path.is_closed() {
                        (cj.min, cj.max) = (lo, hi);
                        if let (Some(a), Some(b)) = (lo, hi)
                            && b - a < path.length()
                        {
                            cj.lap = Some(path.length());
                        }
                    } else {
                        cj.min = Some(lo.map_or(0.0, |v| v.max(0.0)));
                        cj.max = Some(hi.map_or(path.length(), |v| v.min(path.length())));
                    }
                    paths.push(path);
                }
            }
            joints.push(cj);
        }

        // Bodies welded together (fixed joints between moving bodies) turn as one: a gear welded
        // on another gear's shaft turns on that gear's axle (compound gears, planes in ADR-016).
        let mut weld: Vec<usize> = (0..model.bodies.len()).collect();
        fn root(w: &mut [usize], i: usize) -> usize {
            let mut r = i;
            while w[r] != r {
                r = w[r];
            }
            let mut k = i;
            while w[k] != r {
                let next = w[k];
                w[k] = r;
                k = next;
            }
            r
        }
        for j in &model.joints {
            if let JointDef::Fixed(f) = j
                && let (Some(BodyIdx::Moving(a)), Some(BodyIdx::Moving(b))) =
                    (index.get(&f.body_a).copied(), index.get(&f.body_b).copied())
            {
                let (ra, rb) = (root(&mut weld, a), root(&mut weld, b));
                weld[ra] = rb;
            }
        }
        let mut same = |x: Option<BodyIdx>, body: BodyIdx| match (x, body) {
            (Some(BodyIdx::Moving(a)), BodyIdx::Moving(b)) => root(&mut weld, a) == root(&mut weld, b),
            (x, b) => x == Some(b),
        };
        // MVP rule: gear bodies turn about fixed axes (each pinned to ground by a revolute,
        // itself or through bodies welded to it).
        let mut pinned_to_ground = |body: BodyIdx, prismatic: bool| {
            model.joints.iter().any(|j| {
                let (x, y) = match j {
                    JointDef::Revolute(r) if !prismatic => (&r.body_a, &r.body_b),
                    JointDef::Prismatic(p) if prismatic => (&p.body_a, &p.body_b),
                    _ => return false,
                };
                let (x, y) = (index.get(x).copied(), index.get(y).copied());
                (same(x, body) && y == Some(BodyIdx::Ground)) || (same(y, body) && x == Some(BodyIdx::Ground))
            })
        };
        for (gid, ga, gb) in &gears {
            for body in [ga, gb] {
                if *body == BodyIdx::Ground {
                    continue;
                }
                let pinned = pinned_to_ground(*body, false);
                if !pinned {
                    return invalid(format!(
                        "gear '{gid}': each gear body must be pinned to ground by a revolute"
                    ));
                }
            }
        }
        // Rack and pinion (MVP): the pinion turns on a ground pin; the rack slides on ground.
        for (rid, ra, rb) in &racks {
            let mut joined =
                |body: &BodyIdx, prismatic: bool| *body == BodyIdx::Ground || pinned_to_ground(*body, prismatic);
            if !joined(ra, false) {
                return invalid(format!(
                    "rack '{rid}': the pinion must be pinned to ground by a revolute"
                ));
            }
            if !joined(rb, true) {
                return invalid(format!(
                    "rack '{rid}': the rack must slide on ground (a prismatic joint)"
                ));
            }
        }
        let n_joint_rows = b.row_kinds.len();

        let mut driven_joints: HashMap<&str, ()> = HashMap::new();
        let mut driver_joint = Vec::with_capacity(model.drivers.len());
        for (k, d) in model.drivers.iter().enumerate() {
            if seen_ids.insert(d.id.as_str(), ()).is_some() {
                return invalid(format!("duplicate joint/driver id '{}'", d.id));
            }
            let Some(&ji) = joint_index.get(d.joint_id.as_str()) else {
                return invalid(format!("driver '{}' references unknown joint '{}'", d.id, d.joint_id));
            };
            if driven_joints.insert(d.joint_id.as_str(), ()).is_some() {
                return invalid(format!("joint '{}' has more than one driver", d.joint_id));
            }
            let c = match (joints[ji].coord, d.coordinate) {
                (Some(JointCoord::Angle { a, b: bi }), DriverCoordinate::Angle) => CConstraint::RelAngle {
                    a,
                    b: bi,
                    rhs: Rhs::Input(k),
                },
                (Some(JointCoord::Path { col }), DriverCoordinate::Displacement) => CConstraint::CoordEq {
                    col,
                    rhs: Rhs::Input(k),
                },
                (Some(JointCoord::Displacement { a, b: bi, pa, e, pb }), DriverCoordinate::Displacement) => {
                    CConstraint::LineProj {
                        a,
                        b: bi,
                        pa,
                        w: e,
                        pb,
                        rhs: Rhs::Input(k),
                    }
                }
                _ => {
                    return invalid(format!(
                        "driver '{}' coordinate is not valid for joint '{}'",
                        d.id, d.joint_id
                    ));
                }
            };
            let owner = owner_ids.len();
            owner_ids.push(d.id.clone());
            b.push(owner, c);
            driver_joint.push(ji);
        }

        for body in &model.bodies {
            extent = extent.max((body.pose.x - model.ground.pose.x).hypot(body.pose.y - model.ground.pose.y));
        }
        let char_length = match model.characteristic_length {
            Some(l) if l.is_finite() && l > 0.0 => l,
            Some(l) => return invalid(format!("characteristicLength must be positive and finite, got {l}")),
            None if extent > 0.0 => extent,
            None => 1.0,
        };

        let mut compiled = CompiledModel {
            ground_pose: model.ground.pose,
            body_ids,
            body_index: index,
            geometry,
            ground_geometry: model.ground.geometry.clone(),
            initial_q,
            constraints: b.constraints,
            owner_ids,
            joints,
            driver_joint,
            row_kinds: b.row_kinds,
            row_owner: b.row_owner,
            n_inputs: model.drivers.len(),
            n_joint_rows,
            char_length,
            has_corners: paths.iter().any(|p| p.max_corner() > crate::path::CORNER_EPS),
            path_cols,
            paths,
            n_body_coords,
            ropes,
            rope_turns,
        };
        // Whole turns the stored length implies at the authored poses.
        compiled.rope_turns = RopeTurns::at(&compiled, &compiled.initial_q);
        Ok(compiled)
    }

    /// Number of coordinates (3 per moving body, then 1 per path joint).
    pub fn n_coords(&self) -> usize {
        self.initial_q.len()
    }

    /// Number of constraint equations including drivers.
    pub fn n_rows(&self) -> usize {
        self.row_kinds.len()
    }

    /// Number of joint equations (drivers excluded). Driver rows follow them.
    pub fn n_joint_rows(&self) -> usize {
        self.n_joint_rows
    }

    /// Number of driver inputs expected by [`crate::solve_pose`].
    pub fn n_inputs(&self) -> usize {
        self.n_inputs
    }

    /// Moving body ids in `q` order.
    pub fn body_ids(&self) -> &[String] {
        &self.body_ids
    }

    /// Resolve a body id (ground or moving).
    pub fn body(&self, id: &str) -> Option<BodyIdx> {
        self.body_index.get(id).copied()
    }

    /// Joint ids in model order.
    pub fn joint_ids(&self) -> Vec<&str> {
        self.joints.iter().map(|j| j.id.as_str()).collect()
    }

    /// The authored poses as a coordinate vector, usable as an initial guess.
    pub fn initial_q(&self) -> &[f64] {
        &self.initial_q
    }

    /// Whether any path coordinate passes a path corner between poses `a` and `b`.
    pub(crate) fn crosses_corner(&self, a: &[f64], b: &[f64]) -> bool {
        self.has_corners
            && self
                .path_cols
                .iter()
                .any(|&(col, pi)| self.paths[pi].crosses_corner(a[col], b[col]))
    }

    pub fn characteristic_length(&self) -> f64 {
        self.char_length
    }
}
