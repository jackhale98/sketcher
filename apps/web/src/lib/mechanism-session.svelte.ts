/**
 * The live mechanism (M4): the document's mechanism joints loaded into the solver worker, its
 * status (assembled, degrees of freedom, conflicts) and drag-to-explore.
 *
 * The document stays the source of truth: the session reloads the solver model after every
 * document change (loading is cheap), shows solved poses only while a drag is in progress, and
 * a release commits them as one undoable command.
 */

import {
  mechanismView,
  LOCKED_HINT,
  bodyPointToWorld,
  bodyById,
  jointBodies,
  buildSolverModel,
  isSuperseded,
  jointCoordinate,
  posesFromQ,
  worldToLocal,
  type Command,
  type MechanismBuild,
  type ModelInfo,
  type Point,
  type SolverApi,
} from '@mechsketch/app-core';
import type { Pose2, ProjectDocument } from '@mechsketch/schema';

export interface MechanismStatus {
  /** Degrees of freedom of the joints (drivers released), at the current pose. */
  dof: number;
  /** Degrees of freedom left with every driver applied. */
  freeAfterDrivers: number;
  drivers: number;
  /** The motions that drive the mechanism, by name (for messages). */
  driven: string[];
  /** The stored poses satisfy every joint. */
  assembled: boolean;
  /** The joints cannot all hold at once (or the solve failed): why. */
  problem: string | null;
  redundant: number;
  /** Joints the document could not hand to the solver (deleted points, bad paths). */
  issues: string[];
  /** Solved poses that satisfy the joints, when the stored ones do not ("Assemble"). */
  assembledPoses: ReadonlyMap<string, Pose2> | null;
}

/** Positions closer than this (m) count as unchanged; angles likewise (rad). */
const SAME = 1e-9;

function moved(a: Pose2, b: Pose2): boolean {
  return Math.abs(a.x - b.x) > SAME || Math.abs(a.y - b.y) > SAME || Math.abs(a.theta - b.theta) > SAME;
}

/** Replace the poses of the bodies that moved, as one command (null if nothing moved). */
export function posesCommand(doc: ProjectDocument, poses: ReadonlyMap<string, Pose2>): Command | null {
  const bodies = [...poses]
    .map(([id, pose]) => ({ b: bodyById(doc, id), pose }))
    .filter((x) => x.b && moved(x.b.pose, x.pose))
    .map((x) => ({ ...x.b!, pose: x.pose }));
  return bodies.length ? { type: 'replace', items: { bodies } } : null;
}

export class MechanismSession {
  status = $state.raw<MechanismStatus | null>(null);
  /** Solved poses while a drag is in progress (shown instead of the stored ones). */
  poses = $state.raw<ReadonlyMap<string, Pose2> | null>(null);

  private loaded: { info: ModelInfo; build: MechanismBuild } | null = null;
  private loading: Promise<void> | null = null;
  private run = 0;
  private drag: {
    bodyId: string;
    point: [number, number];
    q: Float64Array;
    target: Point | null;
    pump: Promise<void> | null;
    cancelled: boolean;
    /** The poses this drag last solved. */
    poses: ReadonlyMap<string, Pose2> | null;
  } | null = null;

  constructor(
    private readonly solver: () => SolverApi,
    private readonly commit: (cmd: Command, label: string) => void,
    /** Told why when a drag had to stop (the solver failed). */
    private readonly report: (why: string) => void = () => {},
  ) {}

  /** Joined into the mechanism (a mechanism joint reaches it). Pure: from the document. */
  isJointed(doc0: ProjectDocument, bodyId: string): boolean {
    // Joints of parts on layers out of the mechanism don't count (ADR-016).
    const doc = mechanismView(doc0);
    return (
      doc.model.joints.some((j) => j.purpose === 'mechanism' && jointBodies(j).includes(bodyId)) &&
      bodyId !== doc.model.groundBodyId
    );
  }

  /** Reload the solver model for `doc` and recompute the status. Newest call wins. */
  refresh(doc: ProjectDocument): Promise<void> {
    const run = ++this.run;
    const p = this.reload(doc, run);
    this.loading = p;
    return p;
  }

  private async reload(doc: ProjectDocument, run: number): Promise<void> {
    const hasMechanism = doc.model.joints.some((j) => j.purpose === 'mechanism');
    if (!hasMechanism) {
      await this.unload();
      if (run === this.run) this.status = null;
      return;
    }
    const build = buildSolverModel(doc);
    const solver = this.solver();
    let info: ModelInfo;
    try {
      info = await solver.loadModel(build.model);
    } catch (e) {
      if (run !== this.run) return;
      await this.unload();
      this.status = {
        dof: 0,
        freeAfterDrivers: 0,
        drivers: build.drivers.length,
        driven: drivenNames(doc, build.drivers),
        assembled: false,
        problem: `The mechanism could not be loaded: ${e instanceof Error ? e.message : String(e)}`,
        redundant: 0,
        issues: build.issues,
        assembledPoses: null,
      };
      return;
    }
    if (run !== this.run) {
      void solver.unload(info.handle).catch(() => undefined);
      return;
    }
    const old = this.loaded;
    this.loaded = { info, build };
    if (old) void solver.unload(old.info.handle).catch(() => undefined);

    // Hold every driver at the joint's current coordinate; does the stored pose satisfy it all?
    const inputs = new Float64Array(
      build.drivers.map((d) => {
        const j = build.joints.find((x) => x.id === d.jointId)!;
        return jointCoordinate(doc, j) ?? 0;
      }),
    );
    try {
      const [dof, pose] = await Promise.all([
        solver.dof(info.handle, info.initialPose),
        solver.solvePose(info.handle, inputs, info.initialPose, { channel: 'mechanism-status' }),
      ]);
      if (run !== this.run) return;
      const solved = posesFromQ(info.bodyIds, pose.q);
      const stored = posesFromQ(info.bodyIds, info.initialPose);
      const fits = [...solved].every(([id, p]) => !moved(p, stored.get(id)!));
      const off = pose.status.converged && !fits;
      this.status = {
        dof: dof.numericalMobility,
        freeAfterDrivers: dof.freeAfterDrivers,
        drivers: build.drivers.length,
        driven: drivenNames(doc, build.drivers),
        assembled: pose.status.converged && fits,
        problem: pose.status.converged ? null : pose.status.message,
        redundant: dof.redundantEquations,
        issues: build.issues,
        assembledPoses: off ? solved : null,
      };
    } catch (e) {
      if (isSuperseded(e) || run !== this.run) return;
      this.status = {
        dof: 0,
        freeAfterDrivers: 0,
        drivers: build.drivers.length,
        driven: drivenNames(doc, build.drivers),
        assembled: false,
        problem: `The solver failed: ${e instanceof Error ? e.message : String(e)}`,
        redundant: 0,
        issues: build.issues,
        assembledPoses: null,
      };
    }
  }

  /** One short line for the status bar, and the details behind it. */
  summary(): { text: string; detail: string; warn: boolean } | null {
    const st = this.status;
    if (!st) return null;
    const issues = st.issues.length ? ` ${st.issues.join(' ')}` : '';
    if (st.problem) return { text: 'Joints conflict', detail: st.problem + issues, warn: true };
    if (!st.assembled)
      return {
        text: 'Not assembled',
        detail:
          'The parts are not where their joints put them. Assemble moves them into place (one undo step).',
        warn: true,
      };
    // More drives than the joints leave free: the drives fight the joints and nothing runs.
    if (st.drivers > st.dof)
      return {
        text: st.dof === 0 ? 'Locked · driven' : 'Over-driven',
        detail:
          st.dof === 0
            ? `Nothing can move: the joints hold the parts in place (0 degrees of freedom), so a driven joint cannot turn. ${LOCKED_HINT}${issues}`
            : `The joints leave ${st.dof} free motion${st.dof > 1 ? 's' : ''} but ${st.drivers} joints are driven (${st.driven.join(', ')}), so the drives fight each other. Delete a motion in the Studies list.${issues}`,
        warn: true,
      };
    if (st.dof === 0)
      return {
        text: '0 DOF · locked',
        detail: `Nothing can move: the joints hold every part in place. ${LOCKED_HINT}${issues}`,
        warn: st.issues.length > 0,
      };
    const dof = st.drivers > 0 && st.freeAfterDrivers === 0 ? 'Driven' : `${st.dof} DOF`;
    const red = st.redundant ? ` · ${st.redundant} redundant` : '';
    return {
      text: `${dof}${red}`,
      detail:
        `The mechanism moves with ${st.dof} degree${st.dof === 1 ? '' : 's'} of freedom` +
        (st.drivers
          ? `; with its ${st.drivers} driver${st.drivers > 1 ? 's' : ''}, ${st.freeAfterDrivers} left free.`
          : '.') +
        (st.redundant
          ? ` ${st.redundant} joint equation${st.redundant > 1 ? 's are' : ' is'} redundant (consistent, but more than needed).`
          : '') +
        issues,
      warn: st.issues.length > 0,
    };
  }

  private async unload(): Promise<void> {
    const old = this.loaded;
    this.loaded = null;
    if (old)
      await this.solver()
        .unload(old.info.handle)
        .catch(() => undefined);
  }

  /** Move the parts to where the joints say they should be (one undo step). */
  assemble(doc: ProjectDocument): void {
    const p = this.status?.assembledPoses;
    const cmd = p ? posesCommand(doc, p) : null;
    if (cmd) this.commit(cmd, 'Assemble mechanism');
  }

  // ---------- drag-to-explore ----------

  /** A drag (or a range-dial preview) is under way. */
  get dragging(): boolean {
    return this.drag !== null;
  }

  begin(doc: ProjectDocument, bodyId: string, at: Point): void {
    const body = bodyById(doc, bodyId);
    if (!body) return;
    const local = worldToLocal(body.pose, at);
    this.drag = {
      bodyId,
      point: [local.x, local.y],
      q: new Float64Array(0),
      target: null,
      pump: null,
      cancelled: false,
      poses: null,
    };
  }

  move(target: Point): void {
    const d = this.drag;
    if (!d) return;
    d.target = target;
    d.pump ??= this.pump(d)
      .catch((e: unknown) => {
        // The solver failed under the drag: let go of it and say so. What it had solved is dropped.
        if (d.cancelled) return;
        d.cancelled = true;
        d.poses = null;
        this.release(d);
        this.report(e instanceof Error ? e.message : String(e));
      })
      .finally(() => (d.pump = null));
  }

  /** Solve towards the newest target until it settles; targets that arrive meanwhile win. */
  private async pump(d: NonNullable<MechanismSession['drag']>): Promise<void> {
    await this.loading;
    const m = this.loaded;
    if (!m || !m.info.bodyIds.includes(d.bodyId)) return;
    if (!d.q.length) d.q = m.info.initialPose.slice();
    for (let guard = 0; guard < 200 && !d.cancelled; guard++) {
      const t = d.target!;
      let r;
      try {
        r = await this.solver().dragSolve(
          m.info.handle,
          d.q,
          { body: d.bodyId, point: d.point, target: [t.x, t.y] },
          { channel: 'drag' },
        );
      } catch (e) {
        if (isSuperseded(e)) continue;
        throw e;
      }
      if (d.cancelled || this.drag !== d) return;
      if (r.status.converged) {
        d.q = r.q;
        d.poses = posesFromQ(m.info.bodyIds, r.q);
        this.poses = d.poses;
      }
      if (d.target === t && r.settled) return;
    }
  }

  /**
   * Drag a part's point through `targets` in turn, as the mechanism allows, and commit where it
   * ends up as one step. Returns how far the point stayed from the last target (m), or null when
   * the part is not in the mechanism (nothing moved).
   */
  async follow(
    doc: () => ProjectDocument,
    bodyId: string,
    grab: Point,
    targets: Point[],
    label: string,
  ): Promise<number | null> {
    this.begin(doc(), bodyId, grab);
    const d = this.drag;
    const last = targets.at(-1);
    if (!d || !last) return null;
    for (const t of targets) {
      this.move(t);
      await d.pump;
      if (this.drag !== d) return null;
    }
    const pose = d.poses?.get(bodyId);
    const at = pose ? bodyPointToWorld(pose, d.point[0], d.point[1]) : null;
    const miss = at ? Math.hypot(at.x - last.x, at.y - last.y) : null;
    this.end(doc, miss !== null, label);
    return miss;
  }

  end(doc: () => ProjectDocument, commit: boolean, label = 'Move mechanism'): void {
    const d = this.drag;
    if (!d) return;
    if (!commit) {
      d.cancelled = true;
      this.release(d);
      return;
    }
    void (async () => {
      await d.pump;
      // (A new drag may have begun meanwhile: this one still lands, and leaves that one alone.)
      this.release(d);
      const cmd = d.poses ? posesCommand(doc(), d.poses) : null;
      if (cmd) this.commit(cmd, label);
    })();
  }

  private release(d: NonNullable<MechanismSession['drag']>): void {
    if (this.drag !== d) return;
    this.drag = null;
    this.poses = null;
  }
}

/** Names of the motions behind these drivers ("a hidden drive" when one has no motion). */
function drivenNames(doc: ProjectDocument, drivers: readonly { id: string }[]): string[] {
  return drivers.map(
    (d) => doc.studies.find((st) => st.driverIds.includes(d.id))?.name ?? 'a drive with no motion',
  );
}
