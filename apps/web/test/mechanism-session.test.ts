/**
 * Mechanism session (M4): status from the real WASM solver, assembling, and drag-to-explore
 * committed as one command, on a four-bar built with the joint commands.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Primitive, ProjectDocument } from '@mechsketch/schema';
import {
  applyCommand,
  bodyPointToWorld,
  createDocument,
  createSolverClient,
  makePartCommand,
  pinJointCommand,
  ulid,
  type Command,
  type PortLike,
  type SolverApi,
  type SolverRequest,
} from '@mechsketch/app-core';
import { createHandler } from '../src/lib/solver/handler.ts';
import * as wasm from '../src/lib/solver/generated/kinematics.js';
import { MechanismSession } from '../src/lib/mechanism-session.svelte.ts';

let solver: SolverApi;
beforeAll(() => {
  wasm.initSync({
    module: readFileSync(join(import.meta.dirname, '../src/lib/solver/generated/kinematics_bg.wasm')),
  });
  const handle = createHandler(wasm);
  const listeners: ((ev: { data: unknown }) => void)[] = [];
  solver = createSolverClient({
    postMessage: (msg: unknown) =>
      queueMicrotask(() => {
        const out = handle(msg as SolverRequest);
        for (const l of listeners) l({ data: out.response });
      }),
    addEventListener: (_t: 'message', l: (ev: { data: unknown }) => void) => listeners.push(l),
    removeEventListener: () => undefined,
  } as unknown as PortLike);
});

const seg = (x1: number, y1: number, x2: number, y2: number): Primitive => ({
  kind: 'segment',
  id: ulid(),
  start: { x: x1, y: y1 },
  end: { x: x2, y: y2 },
});

/** Crank 20 mm at A=(0,0), coupler to (0.07, 0.05), rocker to B=(0.08, 0). */
function fourBar(): { d: ProjectDocument; crank: string; coupler: string; rocker: string } {
  const A = { x: 0, y: 0 };
  const C1 = { x: 0.012, y: 0.016 }; // |AC1| = 20 mm
  const C2 = { x: 0.07, y: 0.05 };
  const B = { x: 0.08, y: 0 };
  const lines = [seg(A.x, A.y, C1.x, C1.y), seg(C1.x, C1.y, C2.x, C2.y), seg(C2.x, C2.y, B.x, B.y)];
  let d = applyCommand(createDocument({ now: new Date('2026-12-14T12:00:00Z') }), {
    type: 'add',
    primitives: lines,
  }).doc;
  const ids: string[] = [];
  for (const l of lines) {
    const P = makePartCommand(d, [l.id])!;
    d = applyCommand(d, P.command).doc;
    ids.push(P.bodyId);
  }
  const g = d.model.groundBodyId;
  for (const [a, b, at] of [
    [g, ids[0]!, A],
    [ids[0]!, ids[1]!, C1],
    [ids[1]!, ids[2]!, C2],
    [g, ids[2]!, B],
  ] as const)
    d = applyCommand(d, pinJointCommand(d, { kind: 'revolute', a, b, at }).command).doc;
  return { d, crank: ids[0]!, coupler: ids[1]!, rocker: ids[2]! };
}

function session(doc: { d: ProjectDocument }) {
  const commits: { cmd: Command; label: string }[] = [];
  const s = new MechanismSession(
    () => solver,
    (cmd, label) => {
      commits.push({ cmd, label });
      doc.d = applyCommand(doc.d, cmd).doc;
    },
  );
  return { s, commits };
}

const until = async (f: () => boolean) => {
  for (let i = 0; i < 200 && !f(); i++) await new Promise((r) => setTimeout(r, 2));
};

describe('mechanism session', () => {
  it('a four-bar has 1 DOF and is assembled; no mechanism means no status', async () => {
    const fb = fourBar();
    const { s } = session(fb);
    await s.refresh(fb.d);
    expect(s.status).toMatchObject({ dof: 1, assembled: true, problem: null, redundant: 0 });
    expect(s.summary()).toMatchObject({ text: '1 DOF', warn: false });
    await s.refresh(createDocument({ now: new Date() }));
    expect(s.status).toBeNull();
  });

  it('dragging the coupler moves the linkage as the joints allow; release commits one step', async () => {
    const fb = fourBar();
    const { s, commits } = session(fb);
    await s.refresh(fb.d);
    expect(s.isJointed(fb.d, fb.coupler)).toBe(true);
    const grab = { x: 0.04, y: 0.032 };
    s.begin(fb.d, fb.coupler, grab);
    s.move({ x: 0.03, y: 0.045 });
    await until(() => s.poses !== null);
    expect(s.poses!.size).toBe(3);
    s.end(() => fb.d, true);
    await until(() => commits.length > 0);
    expect(commits.map((c) => c.label)).toEqual(['Move mechanism']);
    expect(s.poses).toBeNull();
    // Still assembled after the move; the crank turned (it is not where it was).
    await s.refresh(fb.d);
    expect(s.status).toMatchObject({ assembled: true, dof: 1 });
    const crank = fb.d.model.bodies.find((b) => b.id === fb.crank)!;
    expect(Math.abs(crank.pose.theta)).toBeGreaterThan(0.01);
    // Ground pivots stayed put: crank pin at A still at the origin.
    const j = fb.d.model.joints[0]!;
    if (j.kind !== 'revolute') throw new Error();
    const rp = crank.referencePoints.find((r) => r.id === j.pointB)!;
    const w = bodyPointToWorld(crank.pose, rp.x, rp.y);
    expect(Math.hypot(w.x, w.y)).toBeLessThan(1e-9);
  });

  it('a part moved off its joints is reported as not assembled, and Assemble puts it back', async () => {
    const fb = fourBar();
    const r = fb.d.model.bodies.find((b) => b.id === fb.rocker)!;
    fb.d = applyCommand(fb.d, {
      type: 'replace',
      items: { bodies: [{ ...r, pose: { ...r.pose, x: r.pose.x + 0.003 } }] },
    }).doc;
    const { s, commits } = session(fb);
    await s.refresh(fb.d);
    expect(s.status).toMatchObject({ assembled: false });
    expect(s.summary()!.text).toBe('Not assembled');
    s.assemble(fb.d);
    expect(commits.map((c) => c.label)).toEqual(['Assemble mechanism']);
    await s.refresh(fb.d);
    expect(s.status).toMatchObject({ assembled: true });
  });

  it('a cancelled drag commits nothing', async () => {
    const fb = fourBar();
    const { s, commits } = session(fb);
    await s.refresh(fb.d);
    s.begin(fb.d, fb.coupler, { x: 0.04, y: 0.032 });
    s.move({ x: 0.03, y: 0.045 });
    s.end(() => fb.d, false);
    await new Promise((r) => setTimeout(r, 50));
    expect(commits).toHaveLength(0);
    expect(s.poses).toBeNull();
  });

  it('a solver that fails under a drag lets go of it and says why; the next drag works', async () => {
    const fb = fourBar();
    let broken = false;
    const failing: SolverApi = {
      ...solver,
      dragSolve: (...a) =>
        broken ? Promise.reject(new Error('the solver stopped')) : solver.dragSolve(...a),
    };
    const commits: string[] = [];
    const said: string[] = [];
    const s = new MechanismSession(
      () => failing,
      (_cmd, label) => commits.push(label),
      (why) => said.push(why),
    );
    await s.refresh(fb.d);
    broken = true;
    s.begin(fb.d, fb.coupler, { x: 0.04, y: 0.032 });
    s.move({ x: 0.03, y: 0.045 });
    await until(() => said.length > 0);
    expect(said).toEqual(['the solver stopped']);
    expect(s.dragging).toBe(false);
    s.end(() => fb.d, true); // the release after it commits nothing
    broken = false;
    s.begin(fb.d, fb.coupler, { x: 0.04, y: 0.032 });
    s.move({ x: 0.03, y: 0.045 });
    await until(() => s.poses !== null);
    s.end(() => fb.d, true);
    await until(() => commits.length > 0);
    expect(commits).toEqual(['Move mechanism']);
  });

  it('a drag begun while the last one is landing is not dropped with it', async () => {
    const fb = fourBar();
    const { s, commits } = session(fb);
    await s.refresh(fb.d);
    s.begin(fb.d, fb.coupler, { x: 0.04, y: 0.032 });
    s.move({ x: 0.03, y: 0.045 });
    await until(() => s.poses !== null);
    s.end(() => fb.d, true);
    s.begin(fb.d, fb.rocker, { x: 0.07, y: 0.02 });
    await until(() => commits.length > 0);
    expect(commits).toHaveLength(1);
    expect(s.dragging).toBe(true);
    s.end(() => fb.d, false);
    expect(s.dragging).toBe(false);
  });
});
