/**
 * Solver API contract (plan §7.4, ADR-002, docs/architecture/solver-api.md).
 *
 * The model is loaded into the solver worker once and referred to by a handle. Bulk numbers
 * cross the boundary as Float64Array (transferred, not copied). Every result carries a status.
 */

/** Mirror of kinematics-core `SolverModel` (crates/kinematics-core/src/model.rs). */
export interface SolverModel {
  ground: { id: string; pose?: SolverPose; geometry?: SolverGeom[] };
  /** `geometry` (local frame) is used only for clearance. */
  bodies: { id: string; pose: SolverPose; geometry?: SolverGeom[] }[];
  joints: SolverJoint[];
  drivers?: SolverDriver[];
  /** Metres; derived from geometry when absent. */
  characteristicLength?: number;
}

export interface SolverPose {
  x: number;
  y: number;
  theta: number;
}

type Vec2 = [number, number];

/** Checked after every solve and reported in the status; never solved as an equation. */
export interface RangeLimit {
  min?: number;
  max?: number;
}

/** Joints of plan §9.2. Points are in each body's local frame (m); angles in radians. */
export type SolverJoint =
  | {
      /** Coordinate: angle θ_B − θ_A. */
      kind: 'revolute';
      id: string;
      bodyA: string;
      bodyB: string;
      pointA: Vec2;
      pointB: Vec2;
      limits?: RangeLimit;
    }
  | {
      /** pointB slides on the line through pointA along axisAngle (A's frame); θ_B − θ_A = relativeAngle. Coordinate: displacement along the axis. */
      kind: 'prismatic';
      id: string;
      bodyA: string;
      bodyB: string;
      pointA: Vec2;
      pointB: Vec2;
      axisAngle: number;
      relativeAngle: number;
      limits?: RangeLimit;
    }
  | {
      kind: 'fixed';
      id: string;
      bodyA: string;
      bodyB: string;
      pointA: Vec2;
      pointB: Vec2;
      relativeAngle: number;
    }
  | {
      /** pin (on B) lies on the line slotStart–slotEnd (on A); the ends are limits. Coordinate: displacement from slotStart. */
      kind: 'pinInSlot';
      id: string;
      bodyA: string;
      bodyB: string;
      slotStart: Vec2;
      slotEnd: Vec2;
      pin: Vec2;
      limits?: RangeLimit;
    }
  | {
      /** r_A(θ_A − θ_A0) ± r_B(θ_B − θ_B0) = 0, angles from the ground frame; both bodies pinned to ground. */
      kind: 'gear';
      id: string;
      bodyA: string;
      bodyB: string;
      radiusA: number;
      radiusB: number;
      mesh: 'external' | 'internal';
      thetaA0: number;
      thetaB0: number;
    }
  | {
      /**
       * Rope, always taut over frictionless pulleys: its length along the stops stays `length`
       * (straight runs + radius × wrap on each pulley + end drums' winding). Stops are circles
       * (radius 0 for an anchor) in their body's frame; `ccw` keeps the centre on the rope's
       * left. Only an end may be a drum (angles at authoring, ground frame).
       */
      kind: 'rope';
      id: string;
      elements: {
        body: string;
        center: Vec2;
        radius: number;
        side: 'ccw' | 'cw';
        drum?: { theta0: number; phi0: number };
      }[];
      length: number;
    }
  | {
      /**
       * ADR-014: rack and pinion. r(θ_A − θ_A0) − u·(p_B − originB0) = 0, u = (cos, sin) of
       * axisAngle in the ground frame; the pinion is pinned to ground, the rack slides on ground.
       */
      kind: 'rackPinion';
      id: string;
      bodyA: string;
      bodyB: string;
      radius: number;
      axisAngle: number;
      thetaA0: number;
      originB0: Vec2;
    }
  | {
      /**
       * ADR-013: pin (on B) follows `path` (in A's frame). Adds one solver coordinate s (m along
       * the path) after the body coordinates. Open path: ends are limits [0, L]; closed: wraps.
       * fixed: θ_B − θ_A = relativeAngle; tangent: θ_B − θ_A − φ(s) = relativeAngle; free: no
       * angle equation (a curved slot; relativeAngle ignored).
       */
      kind: 'pinOnPath';
      id: string;
      bodyA: string;
      bodyB: string;
      path: SolverPath;
      pin: Vec2;
      orientation: 'fixed' | 'tangent' | 'free';
      relativeAngle: number;
      limits?: RangeLimit;
    };

/** A path in its body's local frame: segments joined end to end (ADR-013). */
export interface SolverPath {
  segments: SolverPathSeg[];
  closed?: boolean;
}

export type SolverPathSeg =
  | { kind: 'line'; a: Vec2; b: Vec2 }
  /** CCW for positive sweep. */
  | { kind: 'arc'; center: Vec2; radius: number; start: number; sweep: number }
  /** Hermite cubic; t0, t1 are derivatives with respect to u ∈ [0, 1]. */
  | { kind: 'cubic'; p0: Vec2; p1: Vec2; t0: Vec2; t1: Vec2 };

/** Body geometry for clearance, in the body's local frame (m). */
export type SolverGeom =
  | { kind: 'segment'; a: Vec2; b: Vec2 }
  | { kind: 'circle'; center: Vec2; radius: number }
  | { kind: 'arc'; center: Vec2; radius: number; start: number; sweep: number }
  | { kind: 'polyline'; points: Vec2[]; closed?: boolean };

export interface SolverDriver {
  id: string;
  jointId: string;
  /** 'angle' for revolutes; 'displacement' for prismatic, pin-in-slot and path joints. */
  coordinate: 'angle' | 'displacement';
}

export type BranchEvent = 'stopped-at-singularity' | 'continuation-failed';

/** Mirror of kinematics-core `SolveStatus` (plan §9.8). */
export interface SolveStatus {
  converged: boolean;
  iterations: number;
  /** Max abs residual in SI units; null when non-finite. */
  residualNorm: number | null;
  rank: number;
  /** σ_max/σ_min of the scaled Jacobian; null when numerically infinite. */
  conditionEstimate: number | null;
  singularityWarning: boolean;
  redundantConstraints: string[];
  conflictingConstraints: string[];
  limitViolations: { jointId: string; limit: string }[];
  branchEvent?: BranchEvent;
  message: string;
}

export interface DofReport {
  structural: number;
  numericalMobility: number;
  freeAfterDrivers: number;
  redundantEquations: number;
  redundantConstraints: string[];
}

export type ModelHandle = number & { readonly __brand: 'ModelHandle' };

export interface ModelInfo {
  handle: ModelHandle;
  /** Moving body ids in q order: q = [x_1, y_1, θ_1, x_2, …]. */
  bodyIds: string[];
  /** Joint ids in model order (the order of jointCoords). */
  jointIds: string[];
  nCoords: number;
  nInputs: number;
  /** Authored poses as a coordinate vector (default initial guess). */
  initialPose: Float64Array;
}

export interface PoseResult {
  /** Layout: 3 values per moving body in ModelInfo.bodyIds order. */
  q: Float64Array;
  status: SolveStatus;
  /** Time spent inside the solver call in the worker (ms). */
  solveMs: number;
}

export interface SolverInfo {
  solverVersion: string;
}

/** Derivatives with respect to the input parameter s (plan §9.1). */
export interface RateResult {
  /** q' or q'' (same layout as q). */
  rates: Float64Array;
  /** converged = the linear system was consistent (false at singular poses: least-squares values). */
  status: SolveStatus;
}

/** Validity of each sample. */
export const SAMPLE_VALID = 0;
export const SAMPLE_LIMIT = 1;
export const SAMPLE_UNSOLVED = 2;

export interface SampleSpec {
  /** Driver inputs at each sample, row-major steps × nInputs (the caller evaluates driver laws). */
  inputs: Float64Array;
  /** Initial guess for the first sample (default: the model's initial pose). */
  start?: Float64Array;
  /** du/ds at each sample (steps × nInputs): adds qd. */
  inputRates?: Float64Array;
  /** d²u/ds² at each sample: adds qdd (needs inputRates). */
  inputAccels?: Float64Array;
  /** Study onInvalid "stop": stop at the first range-limit violation. */
  stopOnLimit?: boolean;
}

export interface SampleResult {
  /** steps × nCoords, row-major; NaN rows where unsolved. */
  q: Float64Array;
  qd?: Float64Array;
  qdd?: Float64Array;
  /** One per sample: SAMPLE_VALID, SAMPLE_LIMIT or SAMPLE_UNSOLVED. */
  codes: Uint8Array;
  /** First unsolved sample, or null if all were solved. */
  stoppedAt: number | null;
  /** converged = all solved; branchEvent says why sampling stopped. */
  status: SolveStatus;
  solveMs: number;
}

export interface DragTarget {
  /** Moving body being dragged. */
  body: string;
  /** Grabbed point in that body's local frame (m). */
  point: [number, number];
  /** Where it should go (world, m). */
  target: [number, number];
}

export interface DragResult {
  q: Float64Array;
  /** Driver coordinates at the result (drivers are released while dragging). */
  inputs: Float64Array;
  reached: boolean;
  /** Nothing more to do for this target (reached, or as close as it can get). False when the
   * per-call work cap was hit: call again with the same target to continue (e.g. while the
   * pointer rests). */
  settled: boolean;
  /** Remaining distance to the target (m). */
  distance: number;
  /** Joint equations only; converged = the joints hold. */
  status: SolveStatus;
  solveMs: number;
}

export interface SolverClearance {
  /** Minimum distance (m), 0 when overlapping. */
  distance: number;
  overlap: boolean;
  a: [number, number];
  b: [number, number];
  /** Geometric tolerance of the reduction (m). */
  tolerance: number;
}

/** The async API the UI uses. Implemented over a worker port by createSolverClient(). */
export interface SolverApi {
  info(): Promise<SolverInfo>;
  loadModel(model: SolverModel): Promise<ModelInfo>;
  /**
   * Solve the position problem. `inputs`: one coordinate value per driver (driver order).
   * `guess` defaults to the model's initial pose. Requests on the same `channel` are
   * latest-wins: a queued request is superseded (rejected with SupersededError) by a newer one.
   */
  solvePose(
    h: ModelHandle,
    inputs: Float64Array,
    guess?: Float64Array,
    opts?: { channel?: string },
  ): Promise<PoseResult>;
  dof(h: ModelHandle, q: Float64Array): Promise<DofReport>;
  /** Joint coordinates at q in ModelInfo.jointIds order (NaN for fixed and gear joints). */
  jointCoords(h: ModelHandle, q: Float64Array): Promise<Float64Array>;
  velocities(h: ModelHandle, q: Float64Array, inputRates: Float64Array): Promise<RateResult>;
  accelerations(
    h: ModelHandle,
    q: Float64Array,
    qd: Float64Array,
    inputAccels: Float64Array,
  ): Promise<RateResult>;
  /** Sample with branch continuity. Latest-wins per channel (default one per model). */
  sample(h: ModelHandle, spec: SampleSpec, opts?: { channel?: string }): Promise<SampleResult>;
  /** One drag step from `current`. Latest-wins per channel (default one per model). */
  dragSolve(
    h: ModelHandle,
    current: Float64Array,
    target: DragTarget,
    opts?: { channel?: string },
  ): Promise<DragResult>;
  /** Clearance between two bodies' geometry at q; null if either has none. */
  clearance(h: ModelHandle, q: Float64Array, bodyA: string, bodyB: string): Promise<SolverClearance | null>;
  unload(h: ModelHandle): Promise<void>;
  dispose(): void;
}

// ---- Wire protocol (worker <-> main thread) ----

export type SolverRequest =
  | { id: number; op: 'info' }
  | { id: number; op: 'load'; model: SolverModel }
  | { id: number; op: 'solvePose'; handle: number; inputs: Float64Array; guess: Float64Array | null }
  | { id: number; op: 'dof'; handle: number; q: Float64Array }
  | { id: number; op: 'jointCoords'; handle: number; q: Float64Array }
  | { id: number; op: 'velocities'; handle: number; q: Float64Array; rates: Float64Array }
  | {
      id: number;
      op: 'accelerations';
      handle: number;
      q: Float64Array;
      qd: Float64Array;
      accels: Float64Array;
    }
  | {
      id: number;
      op: 'sample';
      handle: number;
      inputs: Float64Array;
      start: Float64Array | null;
      inputRates: Float64Array | null;
      inputAccels: Float64Array | null;
      stopOnLimit: boolean;
    }
  | { id: number; op: 'drag'; handle: number; current: Float64Array; target: DragTarget }
  | { id: number; op: 'clearance'; handle: number; q: Float64Array; bodyA: string; bodyB: string }
  | { id: number; op: 'unload'; handle: number };

export type SolverResponse =
  { id: number; ok: true; result: unknown } | { id: number; ok: false; error: string };

/** Structural subset of Worker/MessagePort, so this package stays DOM-free. */
export interface PortLike {
  postMessage(message: unknown, transfer?: unknown[]): void;
  addEventListener(type: 'message', listener: (ev: { data: unknown }) => void): void;
  removeEventListener(type: 'message', listener: (ev: { data: unknown }) => void): void;
  terminate?(): void;
}
