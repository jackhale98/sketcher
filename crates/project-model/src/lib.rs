//! serde mirror of the project document, JSON Schema v1
//! (`packages/schema/schema/project.v1.schema.json`, the canonical contract).
//!
//! These types exist so Rust code can read and write project files without drifting from the
//! schema. `tests/roundtrip.rs` checks every valid schema example deserialises and serialises
//! back to identical JSON, and that schema-invalid shapes are rejected.

use serde::{Deserialize, Serialize};

pub type Id = String;

macro_rules! model_struct {
    ($(#[$m:meta])* pub struct $name:ident { $($body:tt)* }) => {
        $(#[$m])*
        #[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
        #[serde(rename_all = "camelCase", deny_unknown_fields)]
        pub struct $name { $($body)* }
    };
}

model_struct! {
    pub struct ProjectDocument {
        pub schema_version: u32,
        pub id: Id,
        pub title: String,
        pub created_at: String,
        pub modified_at: String,
        pub units: UnitSettings,
        pub scale: ScaleState,
        pub sketch: SketchModel,
        pub model: MechanismModel,
        pub measurements: Vec<Measurement>,
        pub studies: Vec<Study>,
        pub underlays: Vec<Underlay>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        pub annotations: Option<Vec<Annotation>>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        pub layers: Option<Vec<Layer>>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        pub view: Option<ViewState>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        pub exported_by: Option<ExportedBy>,
    }
}

model_struct! {
    /// A text note (M6); `at` is in the owning part's frame when it has one.
    pub struct Annotation {
        pub id: Id,
        pub text: String,
        pub at: Vec2,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        pub owner_body_id: Option<Id>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        pub layer_id: Option<Id>,
    }
}

model_struct! {
    /// A drawing layer (M6).
    pub struct Layer {
        pub id: Id,
        pub name: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        pub color: Option<String>,
        pub visible: bool,
        pub locked: bool,
        pub in_mechanism: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        pub alternative: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        pub thickness: Option<f64>,
    }
}

model_struct! {
    /// Set only in exported project files (ADR-011).
    pub struct ExportedBy {
        pub app: String,
        pub version: String,
        pub commit: String,
        pub exported_at: String,
    }
}

model_struct! {
    pub struct Vec2 { pub x: f64, pub y: f64 }
}

model_struct! {
    pub struct Pose2 { pub x: f64, pub y: f64, pub theta: f64 }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum LengthUnit {
    Mm,
    Cm,
    M,
    In,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AngleUnit {
    Deg,
    Rad,
}

model_struct! {
    pub struct UnitSettings {
        pub length: LengthUnit,
        pub length_precision: u8,
        pub angle: AngleUnit,
        pub angle_precision: u8,
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ScaleStatus {
    Uncalibrated,
    Calibrated,
    Declared,
}

model_struct! {
    pub struct Calibration {
        pub reference_ids: Vec<Id>,
        pub real_length: f64,
        pub applied_at: String,
    }
}

model_struct! {
    pub struct ScaleState {
        pub status: ScaleStatus,
        pub nominal_metres_per_css_px: f64,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        pub calibration: Option<Calibration>,
    }
}

model_struct! {
    pub struct SketchModel {
        pub strokes: Vec<Stroke>,
        pub primitives: Vec<Primitive>,
    }
}

model_struct! {
    pub struct StrokeStyle { pub color: String, pub width: f64 }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PointerType {
    Mouse,
    Pen,
    Touch,
}

model_struct! {
    pub struct Stroke {
        pub id: Id,
        /// Always `"x,y,t,p"` in v1.
        pub sample_layout: String,
        pub samples: Vec<f64>,
        pub style: StrokeStyle,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        pub owner_body_id: Option<Id>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        pub pointer_type: Option<PointerType>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        pub layer_id: Option<Id>,
    }
}

/// Fields shared by every primitive kind.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PrimitiveCommon {
    pub id: Id,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub owner_body_id: Option<Id>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_stroke_ids: Option<Vec<Id>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub layer_id: Option<Id>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Primitive {
    Point {
        #[serde(flatten)]
        common: PrimitiveCommon,
        at: Vec2,
    },
    #[serde(rename_all = "camelCase")]
    Segment {
        #[serde(flatten)]
        common: PrimitiveCommon,
        start: Vec2,
        end: Vec2,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        typed_length: Option<f64>,
    },
    Circle {
        #[serde(flatten)]
        common: PrimitiveCommon,
        center: Vec2,
        radius: f64,
    },
    #[serde(rename_all = "camelCase")]
    Arc {
        #[serde(flatten)]
        common: PrimitiveCommon,
        center: Vec2,
        radius: f64,
        start_angle: f64,
        sweep_angle: f64,
    },
    Polyline {
        #[serde(flatten)]
        common: PrimitiveCommon,
        points: Vec<Vec2>,
        closed: bool,
    },
}

model_struct! {
    pub struct MechanismModel {
        pub ground_body_id: Id,
        pub bodies: Vec<Body>,
        pub joints: Vec<Joint>,
        pub drivers: Vec<Driver>,
    }
}

model_struct! {
    pub struct ReferencePoint {
        pub id: Id,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        pub name: Option<String>,
        pub x: f64,
        pub y: f64,
    }
}

model_struct! {
    pub struct Body {
        pub id: Id,
        pub name: String,
        pub pose: Pose2,
        pub reference_points: Vec<ReferencePoint>,
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Purpose {
    Mechanism,
    Sweep,
}

model_struct! {
    pub struct RangeLimit {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        pub min: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        pub max: Option<f64>,
    }
}

/// Fields shared by every joint kind.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JointCommon {
    pub id: Id,
    pub body_a: Id,
    pub body_b: Id,
    pub purpose: Purpose,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub limits: Option<RangeLimit>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Mesh {
    External,
    Internal,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PathOrientation {
    Fixed,
    Tangent,
    /// The pin turns freely (a curved slot); `relative_angle` is ignored.
    Free,
}

/// Drawn geometry used as a path: a primitive chain in path order, or one freehand stroke.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(untagged, deny_unknown_fields)]
pub enum PathRef {
    #[serde(rename_all = "camelCase")]
    Primitives {
        primitive_ids: Vec<Id>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        reversed: Option<bool>,
    },
    #[serde(rename_all = "camelCase")]
    Stroke {
        stroke_id: Id,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        reversed: Option<bool>,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Joint {
    #[serde(rename_all = "camelCase")]
    Revolute {
        #[serde(flatten)]
        common: JointCommon,
        point_a: Id,
        point_b: Id,
    },
    #[serde(rename_all = "camelCase")]
    Prismatic {
        #[serde(flatten)]
        common: JointCommon,
        point_a: Id,
        point_b: Id,
        axis_angle: f64,
    },
    #[serde(rename_all = "camelCase")]
    Fixed {
        #[serde(flatten)]
        common: JointCommon,
        point_a: Id,
        point_b: Id,
        relative_angle: f64,
    },
    #[serde(rename_all = "camelCase")]
    PinInSlot {
        #[serde(flatten)]
        common: JointCommon,
        pin: Id,
        slot_start: Id,
        slot_end: Id,
    },
    /// ADR-013: `pin` on body B follows a drawn path owned by body A.
    #[serde(rename_all = "camelCase")]
    PinOnPath {
        #[serde(flatten)]
        common: JointCommon,
        pin: Id,
        path: PathRef,
        orientation: PathOrientation,
        relative_angle: f64,
    },
    #[serde(rename_all = "camelCase")]
    Gear {
        #[serde(flatten)]
        common: JointCommon,
        radius_a: f64,
        radius_b: f64,
        mesh: Mesh,
        #[serde(rename = "thetaA0")]
        theta_a0: f64,
        #[serde(rename = "thetaB0")]
        theta_b0: f64,
    },
    #[serde(rename_all = "camelCase")]
    Belt {
        #[serde(flatten)]
        common: JointCommon,
        radius_a: f64,
        radius_b: f64,
        crossed: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        style: Option<BeltStyle>,
        #[serde(rename = "thetaA0")]
        theta_a0: f64,
        #[serde(rename = "thetaB0")]
        theta_b0: f64,
    },
    #[serde(rename_all = "camelCase")]
    RackPinion {
        #[serde(flatten)]
        common: JointCommon,
        radius: f64,
        axis_angle: f64,
        #[serde(rename = "thetaA0")]
        theta_a0: f64,
        #[serde(rename = "originB0")]
        origin_b0: Vec2,
    },
    #[serde(rename_all = "camelCase")]
    Rope {
        #[serde(flatten)]
        common: JointCommon,
        stops: Vec<RopeStop>,
        length: f64,
    },
}

/// Which way a rope passes a stop.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RopeSide {
    Ccw,
    Cw,
}

/// A rope end wound on a drum: angles at authoring, ground frame.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RopeDrum {
    pub theta0: f64,
    pub phi0: f64,
}

/// One stop on a rope's route.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RopeStop {
    pub body: Id,
    pub center: Vec2,
    pub radius: f64,
    pub side: RopeSide,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub primitive_id: Option<Id>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub drum: Option<RopeDrum>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum BeltStyle {
    Belt,
    Chain,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Coordinate {
    Angle,
    Displacement,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum DriverLaw {
    Linear { start: f64, end: f64 },
    Expression { expr: String },
}

model_struct! {
    pub struct Driver {
        pub id: Id,
        pub joint_id: Id,
        pub coordinate: Coordinate,
        pub law: DriverLaw,
        pub purpose: Purpose,
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PointRole {
    Start,
    End,
    Center,
    Mid,
    At,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum PointRef {
    #[serde(rename_all = "camelCase")]
    BodyPoint {
        body_id: Id,
        point_id: Id,
    },
    #[serde(rename_all = "camelCase")]
    PrimitivePoint {
        primitive_id: Id,
        role: PointRole,
    },
    World {
        x: f64,
        y: f64,
    },
}

/// `PointRef | LineRef`, discriminated by `kind` (`"segment"` is a line reference).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum GeomRef {
    #[serde(rename_all = "camelCase")]
    BodyPoint {
        body_id: Id,
        point_id: Id,
    },
    #[serde(rename_all = "camelCase")]
    PrimitivePoint {
        primitive_id: Id,
        role: PointRole,
    },
    World {
        x: f64,
        y: f64,
    },
    #[serde(rename_all = "camelCase")]
    Segment {
        primitive_id: Id,
    },
}

model_struct! {
    pub struct LineRef {
        /// Always `"segment"`.
        pub kind: String,
        pub primitive_id: Id,
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum TargetOp {
    #[serde(rename = ">=")]
    Ge,
    #[serde(rename = "<=")]
    Le,
    #[serde(rename = "==")]
    Eq,
}

model_struct! {
    pub struct Target {
        pub op: TargetOp,
        pub value: f64,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        pub tolerance: Option<f64>,
    }
}

/// Fields shared by every measurement kind.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MeasurementCommon {
    pub id: Id,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target: Option<Target>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hidden: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum AngleBetween {
    #[serde(rename_all = "camelCase")]
    Lines { line_a: LineRef, line_b: LineRef },
    #[serde(rename_all = "camelCase")]
    Points {
        vertex: PointRef,
        arm_a: PointRef,
        arm_b: PointRef,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Measurement {
    Distance {
        #[serde(flatten)]
        common: MeasurementCommon,
        from: PointRef,
        to: GeomRef,
    },
    Delta {
        #[serde(flatten)]
        common: MeasurementCommon,
        from: PointRef,
        to: PointRef,
    },
    Angle {
        #[serde(flatten)]
        common: MeasurementCommon,
        between: AngleBetween,
    },
    Position {
        #[serde(flatten)]
        common: MeasurementCommon,
        point: PointRef,
    },
    #[serde(rename_all = "camelCase")]
    Clearance {
        #[serde(flatten)]
        common: MeasurementCommon,
        body_a: Id,
        body_b: Id,
        stroke_tolerance: f64,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum StudyKind {
    Sweep,
    Motion,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum OnInvalid {
    Stop,
    Continue,
}

model_struct! {
    pub struct Study {
        pub id: Id,
        pub name: String,
        pub kind: StudyKind,
        pub driver_ids: Vec<Id>,
        pub range: [f64; 2],
        pub steps: u32,
        pub measurement_ids: Vec<Id>,
        pub on_invalid: OnInvalid,
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum UnderlaySource {
    #[serde(rename_all = "camelCase")]
    Blob { blob_id: Id, media_type: String },
    #[serde(rename_all = "camelCase")]
    Embedded { media_type: String, data: String },
}

model_struct! {
    pub struct ImageSize { pub width: u32, pub height: u32 }
}

model_struct! {
    pub struct UnderlayTransform {
        pub x: f64,
        pub y: f64,
        pub theta: f64,
        pub metres_per_image_px: f64,
    }
}

model_struct! {
    pub struct Underlay {
        pub id: Id,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        pub name: Option<String>,
        pub source: UnderlaySource,
        pub image_size: ImageSize,
        pub transform: UnderlayTransform,
        pub opacity: f64,
        pub locked: bool,
        pub hidden: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        pub calibrated: Option<bool>,
    }
}

model_struct! {
    pub struct ViewState { pub center: Vec2, pub zoom: f64 }
}

impl ProjectDocument {
    /// Read a document, rejecting unknown fields like the JSON Schema does.
    ///
    /// serde cannot combine `deny_unknown_fields` with the `flatten` of primitives, joints and
    /// measurements: a field no type knows would be dropped without a word. Whatever the types
    /// did not take is missing when they are written back, so that is checked here.
    pub fn from_json(s: &str) -> serde_json::Result<Self> {
        let input: serde_json::Value = serde_json::from_str(s)?;
        let doc = Self::deserialize(&input)?;
        match dropped_field(&input, &serde_json::to_value(&doc)?) {
            None => Ok(doc),
            Some(path) => Err(serde::de::Error::custom(format!("unknown field `{path}`"))),
        }
    }
}

/// Path of the first object field in `input` that `kept` does not have.
fn dropped_field(input: &serde_json::Value, kept: &serde_json::Value) -> Option<String> {
    use serde_json::Value::{Array, Object};
    let within = |at: String, a, b| {
        dropped_field(a, b).map(|rest| match rest.starts_with('[') {
            true => at + &rest,
            false => at + "." + &rest,
        })
    };
    match (input, kept) {
        (Object(a), Object(b)) => a.iter().find_map(|(k, v)| match b.get(k) {
            None => Some(k.clone()),
            Some(w) => within(k.clone(), v, w),
        }),
        (Array(a), Array(b)) => a
            .iter()
            .zip(b)
            .enumerate()
            .find_map(|(i, (v, w))| within(format!("[{i}]"), v, w)),
        _ => None,
    }
}
