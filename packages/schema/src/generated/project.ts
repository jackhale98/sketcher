/* eslint-disable */
/**
 * GENERATED from schema/project.v1.schema.json by scripts/generate-types.mjs.
 * Do not edit by hand. Run `pnpm gen:types`.
 */

/**
 * ULID (Crockford base32, 26 characters).
 *
 * This interface was referenced by `ProjectDocument`'s JSON-Schema
 * via the `definition` "Id".
 */
export type Id = string;
/**
 * Metres, > 0.
 *
 * This interface was referenced by `ProjectDocument`'s JSON-Schema
 * via the `definition` "PositiveLength".
 */
export type PositiveLength = number;
/**
 * Fitted or authored geometry. Coordinates are world-frame, or the owner body's local frame when ownerBodyId is set.
 *
 * This interface was referenced by `ProjectDocument`'s JSON-Schema
 * via the `definition` "Primitive".
 */
export type Primitive =
  PointPrimitive | SegmentPrimitive | CirclePrimitive | ArcPrimitive | PolylinePrimitive;
/**
 * This interface was referenced by `ProjectDocument`'s JSON-Schema
 * via the `definition` "PointPrimitive".
 */
export type PointPrimitive = PrimitiveCommon & {
  kind: 'point';
  at: Vec2;
};
/**
 * Metres.
 *
 * This interface was referenced by `ProjectDocument`'s JSON-Schema
 * via the `definition` "Length".
 */
export type Length = number;
/**
 * This interface was referenced by `ProjectDocument`'s JSON-Schema
 * via the `definition` "SegmentPrimitive".
 */
export type SegmentPrimitive = PrimitiveCommon & {
  kind: 'segment';
  start: Vec2;
  end: Vec2;
  /**
   * Metres, > 0.
   */
  typedLength?: number;
};
/**
 * This interface was referenced by `ProjectDocument`'s JSON-Schema
 * via the `definition` "CirclePrimitive".
 */
export type CirclePrimitive = PrimitiveCommon & {
  kind: 'circle';
  center: Vec2;
  radius: PositiveLength;
};
/**
 * This interface was referenced by `ProjectDocument`'s JSON-Schema
 * via the `definition` "ArcPrimitive".
 */
export type ArcPrimitive = PrimitiveCommon & {
  kind: 'arc';
  center: Vec2;
  radius: PositiveLength;
  startAngle: Angle;
  /**
   * Signed sweep, CCW positive, non-zero, |sweep| <= 2π.
   */
  sweepAngle: number;
};
/**
 * Radians, CCW positive.
 *
 * This interface was referenced by `ProjectDocument`'s JSON-Schema
 * via the `definition` "Angle".
 */
export type Angle = number;
/**
 * This interface was referenced by `ProjectDocument`'s JSON-Schema
 * via the `definition` "PolylinePrimitive".
 */
export type PolylinePrimitive = PrimitiveCommon & {
  kind: 'polyline';
  /**
   * @minItems 2
   */
  points: [Vec2, Vec2, ...Vec2[]];
  closed: boolean;
};
/**
 * This interface was referenced by `ProjectDocument`'s JSON-Schema
 * via the `definition` "Joint".
 */
export type Joint =
  | RevoluteJoint
  | PrismaticJoint
  | FixedJoint
  | PinInSlotJoint
  | GearJoint
  | PinOnPathJoint
  | BeltJoint
  | RackPinionJoint
  | RopeJoint;
/**
 * Point pointA on bodyA coincides with point pointB on bodyB. Coordinate: angle = θ_B − θ_A.
 *
 * This interface was referenced by `ProjectDocument`'s JSON-Schema
 * via the `definition` "RevoluteJoint".
 */
export type RevoluteJoint = JointCommon & {
  kind: 'revolute';
  pointA: Id;
  pointB: Id;
};
/**
 * pointB on bodyB slides on the line through pointA along axisAngle (in bodyA's frame); relative rotation fixed. Coordinate: displacement along the axis.
 *
 * This interface was referenced by `ProjectDocument`'s JSON-Schema
 * via the `definition` "PrismaticJoint".
 */
export type PrismaticJoint = JointCommon & {
  kind: 'prismatic';
  pointA: Id;
  pointB: Id;
  axisAngle: Angle;
};
/**
 * This interface was referenced by `ProjectDocument`'s JSON-Schema
 * via the `definition` "FixedJoint".
 */
export type FixedJoint = JointCommon & {
  kind: 'fixed';
  pointA: Id;
  pointB: Id;
  relativeAngle: Angle;
};
/**
 * Pin point on bodyB lies on the line through slotStart and slotEnd on bodyA. Slot ends are range limits, not equations. Coordinate: displacement from slotStart.
 *
 * This interface was referenced by `ProjectDocument`'s JSON-Schema
 * via the `definition` "PinInSlotJoint".
 */
export type PinInSlotJoint = JointCommon & {
  kind: 'pinInSlot';
  pin: Id;
  slotStart: Id;
  slotEnd: Id;
};
/**
 * Fixed-axis gear pair: r_A(θ_A − θ_A0) ± r_B(θ_B − θ_B0) = 0 (plus external, minus internal). Both gear bodies must be pinned to ground by revolutes (MVP).
 *
 * This interface was referenced by `ProjectDocument`'s JSON-Schema
 * via the `definition` "GearJoint".
 */
export type GearJoint = JointCommon & {
  kind: 'gear';
  radiusA: PositiveLength;
  radiusB: PositiveLength;
  mesh: 'external' | 'internal';
  thetaA0: Angle;
  thetaB0: Angle;
};
/**
 * Pin point on bodyB follows a drawn path owned by bodyA (ADR-013). Coordinate: distance along the path from its start (m); on an open path the ends are range limits, a closed path wraps. orientation 'fixed': θ_B − θ_A = relativeAngle; 'tangent': θ_B − θ_A − φ(s) = relativeAngle, φ the path direction; 'free': the pin turns freely in the path, like a pin in a slot (relativeAngle is ignored).
 *
 * This interface was referenced by `ProjectDocument`'s JSON-Schema
 * via the `definition` "PinOnPathJoint".
 */
export type PinOnPathJoint = JointCommon & {
  kind: 'pinOnPath';
  pin: Id;
  path: PathRef;
  orientation: 'fixed' | 'tangent' | 'free';
  relativeAngle: Angle;
};
/**
 * Drawn geometry used as a path, owned by the joint's bodyA (loose geometry when bodyA is ground). Either a chain of primitives in path order, joined end to end (segments, arcs, polylines, or a single circle), or one freehand stroke (smoothed when used; the ink is never changed). reversed flips the direction.
 *
 * This interface was referenced by `ProjectDocument`'s JSON-Schema
 * via the `definition` "PathRef".
 */
export type PathRef =
  | {
      /**
       * @minItems 1
       */
      primitiveIds: [Id, ...Id[]];
      reversed?: boolean;
    }
  | {
      strokeId: Id;
      reversed?: boolean;
    };
/**
 * Belt or chain between two pulleys on fixed axes (ADR-014): r_A(θ_A − θ_A0) − r_B(θ_B − θ_B0) = 0 for an open belt (both turn the same way), + for a crossed one. Both pulley bodies must be pinned to ground by revolutes (MVP). `style` only changes how it is drawn.
 *
 * This interface was referenced by `ProjectDocument`'s JSON-Schema
 * via the `definition` "BeltJoint".
 */
export type BeltJoint = JointCommon & {
  kind: 'belt';
  radiusA: PositiveLength;
  radiusB: PositiveLength;
  crossed: boolean;
  style?: 'belt' | 'chain';
  thetaA0: Angle;
  thetaB0: Angle;
};
/**
 * Rack and pinion (ADR-014): the pinion (bodyA) turning by Δθ moves the rack (bodyB) by radius·Δθ along axisAngle (ground frame): radius(θ_A − θ_A0) − u·(p_B − originB0) = 0, u = (cos axisAngle, sin axisAngle), p_B the rack body's origin. The pinion must be pinned to ground and the rack slide on ground (MVP).
 *
 * This interface was referenced by `ProjectDocument`'s JSON-Schema
 * via the `definition` "RackPinionJoint".
 */
export type RackPinionJoint = JointCommon & {
  kind: 'rackPinion';
  radius: PositiveLength;
  axisAngle: Angle;
  thetaA0: Angle;
  originB0: Vec2;
};
/**
 * Rope or cable, always taut, over frictionless pulleys: its length along the route of stops stays `length` (the sum of the straight runs, of radius × wrap angle on each pulley, and of each end drum's winding). Removes one degree of freedom; no coordinate, not drivable. bodyA is the first stop's body and bodyB the last's (they may be the same, e.g. both ground).
 *
 * This interface was referenced by `ProjectDocument`'s JSON-Schema
 * via the `definition` "RopeJoint".
 */
export type RopeJoint = JointCommon & {
  kind: 'rope';
  /**
   * @minItems 2
   */
  stops: [RopeStop, RopeStop, ...RopeStop[]];
  length: PositiveLength;
};
/**
 * References may dangle after deletion; such measurements are reported as broken, not removed.
 *
 * This interface was referenced by `ProjectDocument`'s JSON-Schema
 * via the `definition` "Measurement".
 */
export type Measurement =
  DistanceMeasurement | DeltaMeasurement | AngleMeasurement | PositionMeasurement | ClearanceMeasurement;
/**
 * This interface was referenced by `ProjectDocument`'s JSON-Schema
 * via the `definition` "DistanceMeasurement".
 */
export type DistanceMeasurement = MeasurementCommon & {
  kind: 'distance';
  from: PointRef;
  to: PointRef | LineRef;
};
/**
 * This interface was referenced by `ProjectDocument`'s JSON-Schema
 * via the `definition` "PointRef".
 */
export type PointRef =
  | {
      kind: 'bodyPoint';
      bodyId: Id;
      pointId: Id;
    }
  | {
      kind: 'primitivePoint';
      primitiveId: Id;
      role: 'start' | 'end' | 'center' | 'mid' | 'at';
    }
  | {
      kind: 'world';
      x: Length;
      y: Length;
    };
/**
 * This interface was referenced by `ProjectDocument`'s JSON-Schema
 * via the `definition` "DeltaMeasurement".
 */
export type DeltaMeasurement = MeasurementCommon & {
  kind: 'delta';
  from: PointRef;
  to: PointRef;
};
/**
 * This interface was referenced by `ProjectDocument`'s JSON-Schema
 * via the `definition` "AngleMeasurement".
 */
export type AngleMeasurement = MeasurementCommon & {
  kind: 'angle';
  between:
    | {
        kind: 'lines';
        lineA: LineRef;
        lineB: LineRef;
      }
    | {
        kind: 'points';
        vertex: PointRef;
        armA: PointRef;
        armB: PointRef;
      };
};
/**
 * This interface was referenced by `ProjectDocument`'s JSON-Schema
 * via the `definition` "PositionMeasurement".
 */
export type PositionMeasurement = MeasurementCommon & {
  kind: 'position';
  point: PointRef;
};
/**
 * This interface was referenced by `ProjectDocument`'s JSON-Schema
 * via the `definition` "ClearanceMeasurement".
 */
export type ClearanceMeasurement = MeasurementCommon & {
  kind: 'clearance';
  bodyA: Id;
  bodyB: Id;
  /**
   * Metres, > 0.
   */
  strokeTolerance: number;
};

/**
 * Mechanical Sketchbook project document, schema version 1. All stored lengths are metres, angles radians (CCW positive), in the world frame (x right, y up) unless a field says it is in a body's local frame. Referential integrity (ids that must exist) is checked by validateDocument(), not by this schema.
 */
export interface ProjectDocument {
  schemaVersion: 1;
  id: Id;
  title: string;
  createdAt: string;
  modifiedAt: string;
  units: UnitSettings;
  scale: ScaleState;
  sketch: SketchModel;
  model: MechanismModel;
  measurements: Measurement[];
  studies: Study[];
  underlays: Underlay[];
  /**
   * Text notes on the sheet (M6). Optional; absent means none.
   */
  annotations?: Annotation[];
  /**
   * Drawing layers, bottom first. Absent: one layer holds everything.
   */
  layers?: Layer[];
  view?: ViewState;
  /**
   * Set only in exported project files (ADR-011): the app that wrote the file and when. Ignored on import.
   */
  exportedBy?: {
    app: string;
    version: string;
    commit: string;
    exportedAt: string;
  };
}
/**
 * Display settings only. Stored values are always SI.
 *
 * This interface was referenced by `ProjectDocument`'s JSON-Schema
 * via the `definition` "UnitSettings".
 */
export interface UnitSettings {
  length: 'mm' | 'cm' | 'm' | 'in';
  /**
   * Decimal places shown for lengths.
   */
  lengthPrecision: number;
  angle: 'deg' | 'rad';
  anglePrecision: number;
}
/**
 * This interface was referenced by `ProjectDocument`'s JSON-Schema
 * via the `definition` "ScaleState".
 */
export interface ScaleState {
  /**
   * uncalibrated: nominal scale in use, values shown with '~'. calibrated: set from a reference length. declared: user stated the scale at creation.
   */
  status: 'uncalibrated' | 'calibrated' | 'declared';
  /**
   * World metres per CSS pixel at 100% zoom, used to place input while uncalibrated. Default 0.00025 (0.25 mm).
   */
  nominalMetresPerCssPx: number;
  calibration?: {
    /**
     * @minItems 1
     */
    referenceIds: [Id, ...Id[]];
    realLength: PositiveLength;
    appliedAt: string;
  };
}
/**
 * This interface was referenced by `ProjectDocument`'s JSON-Schema
 * via the `definition` "SketchModel".
 */
export interface SketchModel {
  strokes: Stroke[];
  primitives: Primitive[];
}
/**
 * Raw freehand ink. Samples are never modified destructively. Coordinates are world-frame, or the owner body's local frame when ownerBodyId is set.
 *
 * This interface was referenced by `ProjectDocument`'s JSON-Schema
 * via the `definition` "Stroke".
 */
export interface Stroke {
  id: Id;
  /**
   * Flat sample layout: x (m), y (m), t (ms since stroke start), p (pressure 0..1, or -1 when the device gave none).
   */
  sampleLayout: 'x,y,t,p';
  samples: number[];
  style: {
    color: string;
    /**
     * Metres, > 0.
     */
    width: number;
  };
  ownerBodyId?: Id;
  pointerType?: 'mouse' | 'pen' | 'touch';
  /**
   * ULID (Crockford base32, 26 characters).
   */
  layerId?: string;
}
/**
 * This interface was referenced by `ProjectDocument`'s JSON-Schema
 * via the `definition` "PrimitiveCommon".
 */
export interface PrimitiveCommon {
  id: Id;
  ownerBodyId?: Id;
  /**
   * Provenance: strokes this primitive was fitted from.
   */
  sourceStrokeIds?: Id[];
  /**
   * ULID (Crockford base32, 26 characters).
   */
  layerId?: string;
}
/**
 * This interface was referenced by `ProjectDocument`'s JSON-Schema
 * via the `definition` "Vec2".
 */
export interface Vec2 {
  x: Length;
  y: Length;
}
/**
 * This interface was referenced by `ProjectDocument`'s JSON-Schema
 * via the `definition` "MechanismModel".
 */
export interface MechanismModel {
  groundBodyId: Id;
  /**
   * @minItems 1
   */
  bodies: [Body, ...Body[]];
  joints: Joint[];
  drivers: Driver[];
}
/**
 * This interface was referenced by `ProjectDocument`'s JSON-Schema
 * via the `definition` "Body".
 */
export interface Body {
  id: Id;
  name: string;
  pose: Pose2;
  /**
   * Named points in the body's local frame. Joints and measurements refer to these by id.
   */
  referencePoints: {
    id: Id;
    name?: string;
    x: Length;
    y: Length;
  }[];
}
/**
 * Pose of a body frame in the world frame.
 *
 * This interface was referenced by `ProjectDocument`'s JSON-Schema
 * via the `definition` "Pose2".
 */
export interface Pose2 {
  x: Length;
  y: Length;
  theta: Angle;
}
/**
 * This interface was referenced by `ProjectDocument`'s JSON-Schema
 * via the `definition` "JointCommon".
 */
export interface JointCommon {
  id: Id;
  bodyA: Id;
  bodyB: Id;
  purpose: 'mechanism' | 'sweep';
  limits?: RangeLimit;
}
/**
 * One-sided or two-sided bound on the joint coordinate (radians or metres). Checked after solving, never solved as an equation.
 *
 * This interface was referenced by `ProjectDocument`'s JSON-Schema
 * via the `definition` "RangeLimit".
 */
export interface RangeLimit {
  min?: number;
  max?: number;
}
/**
 * One stop on a rope's route, in order from the start: a circle of `radius` (0 for an anchor point or an eyelet) centred at `center` in `body`'s frame, passed counter-clockwise (`ccw`, the centre on the rope's left as it travels from the start) or clockwise. `primitiveId` is the drawn circle it wraps, if any. Only the first or last stop may be a drum, whose turning winds the rope on or off; `theta0` and `phi0` are the drum body's angle and the rope's direction at authoring, in the ground frame.
 *
 * This interface was referenced by `ProjectDocument`'s JSON-Schema
 * via the `definition` "RopeStop".
 */
export interface RopeStop {
  body: Id;
  center: Vec2;
  radius: number;
  side: 'ccw' | 'cw';
  primitiveId?: Id;
  drum?: {
    theta0: Angle;
    phi0: Angle;
  };
}
/**
 * Prescribes a joint coordinate as a function of the input parameter s.
 *
 * This interface was referenced by `ProjectDocument`'s JSON-Schema
 * via the `definition` "Driver".
 */
export interface Driver {
  id: Id;
  jointId: Id;
  coordinate: 'angle' | 'displacement';
  law:
    | {
        kind: 'linear';
        start: number;
        end: number;
      }
    | {
        kind: 'expression';
        expr: string;
      };
  purpose: 'mechanism' | 'sweep';
}
/**
 * This interface was referenced by `ProjectDocument`'s JSON-Schema
 * via the `definition` "MeasurementCommon".
 */
export interface MeasurementCommon {
  id: Id;
  name: string;
  target?: Target;
  hidden?: boolean;
}
/**
 * This interface was referenced by `ProjectDocument`'s JSON-Schema
 * via the `definition` "Target".
 */
export interface Target {
  op: '>=' | '<=' | '==';
  value: number;
  tolerance?: number;
}
/**
 * A segment primitive used as a line.
 *
 * This interface was referenced by `ProjectDocument`'s JSON-Schema
 * via the `definition` "LineRef".
 */
export interface LineRef {
  kind: 'segment';
  primitiveId: Id;
}
/**
 * This interface was referenced by `ProjectDocument`'s JSON-Schema
 * via the `definition` "Study".
 */
export interface Study {
  id: Id;
  name: string;
  kind: 'sweep' | 'motion';
  /**
   * @minItems 1
   */
  driverIds: [Id, ...Id[]];
  /**
   * Range of the input parameter s.
   *
   * @minItems 2
   * @maxItems 2
   */
  range: [unknown, unknown];
  steps: number;
  measurementIds: Id[];
  onInvalid: 'stop' | 'continue';
}
/**
 * This interface was referenced by `ProjectDocument`'s JSON-Schema
 * via the `definition` "Underlay".
 */
export interface Underlay {
  id: Id;
  name?: string;
  source:
    | {
        kind: 'blob';
        blobId: Id;
        mediaType: 'image/png' | 'image/jpeg' | 'image/webp';
      }
    | {
        kind: 'embedded';
        mediaType: 'image/png' | 'image/jpeg' | 'image/webp';
        data: string;
      };
  imageSize: {
    width: number;
    height: number;
  };
  /**
   * Image pixel (0,0) is the top-left corner; image y runs down. The transform places the image's top-left at (x, y), rotated by theta, with metresPerImagePx scale.
   */
  transform: {
    x: Length;
    y: Length;
    theta: Angle;
    metresPerImagePx: number;
  };
  opacity: number;
  locked: boolean;
  hidden: boolean;
  calibrated?: boolean;
}
/**
 * A text note. `at` is in the owning part's frame when ownerBodyId is set (the note moves with the part), else in the world.
 *
 * This interface was referenced by `ProjectDocument`'s JSON-Schema
 * via the `definition` "Annotation".
 */
export interface Annotation {
  id: Id;
  text: string;
  at: Vec2;
  ownerBodyId?: Id;
  /**
   * ULID (Crockford base32, 26 characters).
   */
  layerId?: string;
}
/**
 * A drawing layer. Parts take the layer of their geometry. A layer not in the mechanism keeps its parts out of solving, clearance and suggestions; alternatives are layers of which the app keeps at most one in the mechanism.
 *
 * This interface was referenced by `ProjectDocument`'s JSON-Schema
 * via the `definition` "Layer".
 */
export interface Layer {
  id: Id;
  name: string;
  /**
   * Display colour of the layer's ink and geometry; absent: the app's default colours.
   */
  color?: string;
  visible: boolean;
  locked: boolean;
  inMechanism: boolean;
  alternative?: boolean;
  /**
   * Thickness of the layer's plane (m). Layers stack bottom-up in list order; options to compare share one slot. Absent: 3 mm.
   */
  thickness?: number;
}
/**
 * This interface was referenced by `ProjectDocument`'s JSON-Schema
 * via the `definition` "ViewState".
 */
export interface ViewState {
  center: Vec2;
  /**
   * Multiplier on the nominal scale (1 = 100%).
   */
  zoom: number;
}
