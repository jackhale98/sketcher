import { describe, expect, it } from 'vitest';
import { LatestWins, SupersededError } from '../src/solver/latest-wins.ts';
import { createSolverClient } from '../src/solver/client.ts';
import type { PortLike, SolverRequest } from '../src/solver/api.ts';

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('LatestWins', () => {
  it('runs immediately when idle', async () => {
    const lw = new LatestWins();
    await expect(lw.schedule('a', async () => 1)).resolves.toBe(1);
  });

  it('supersedes queued requests, keeps the in-flight one, runs the newest', async () => {
    const lw = new LatestWins();
    const first = deferred<string>();
    const ran: string[] = [];
    const p1 = lw.schedule('drag', () => (ran.push('1'), first.promise));
    const p2 = lw.schedule('drag', async () => (ran.push('2'), '2'));
    const p3 = lw.schedule('drag', async () => (ran.push('3'), '3'));
    await expect(p2).rejects.toBeInstanceOf(SupersededError);
    first.resolve('1');
    await expect(p1).resolves.toBe('1');
    await expect(p3).resolves.toBe('3');
    expect(ran).toEqual(['1', '3']);
  });

  it('keeps channels independent', async () => {
    const lw = new LatestWins();
    const a = deferred<string>();
    const pa = lw.schedule('a', () => a.promise);
    const pb = lw.schedule('b', async () => 'b');
    await expect(pb).resolves.toBe('b');
    a.resolve('a');
    await expect(pa).resolves.toBe('a');
  });

  it('continues with queued work after a failure', async () => {
    const lw = new LatestWins();
    const a = deferred<string>();
    const p1 = lw.schedule('x', () => a.promise);
    const p2 = lw.schedule('x', async () => 'ok');
    a.reject(new Error('boom'));
    await expect(p1).rejects.toThrow('boom');
    await expect(p2).resolves.toBe('ok');
    expect(lw.busyChannels).toBe(0);
  });
});

/** In-memory port whose "worker" answers solvePose after a manual release. */
function fakePort() {
  const listeners = new Set<(ev: { data: unknown }) => void>();
  const requests: SolverRequest[] = [];
  const port: PortLike = {
    postMessage: (m) => void requests.push(m as SolverRequest),
    addEventListener: (_t, l) => void listeners.add(l),
    removeEventListener: (_t, l) => void listeners.delete(l),
  };
  const reply = (id: number, result: unknown) =>
    listeners.forEach((l) => l({ data: { id, ok: true, result } }));
  return { port, requests, reply };
}

describe('createSolverClient', () => {
  it('sends only the newest of several rapid solvePose calls after the in-flight one', async () => {
    const { port, requests, reply } = fakePort();
    const client = createSolverClient(port);
    const h = 1 as never;
    const p1 = client.solvePose(h, new Float64Array([1]));
    const p2 = client.solvePose(h, new Float64Array([2]));
    const p3 = client.solvePose(h, new Float64Array([3]));
    expect(requests).toHaveLength(1);
    await expect(p2).rejects.toBeInstanceOf(SupersededError);
    reply(requests[0]!.id, { q: new Float64Array(), status: {}, solveMs: 0 });
    await p1;
    await Promise.resolve();
    expect(requests).toHaveLength(2);
    const second = requests[1] as Extract<SolverRequest, { op: 'solvePose' }>;
    expect(Array.from(second.inputs)).toEqual([3]);
    reply(second.id, { q: new Float64Array(), status: {}, solveMs: 0 });
    await expect(p3).resolves.toBeDefined();
  });

  it('does not detach the caller’s arrays', async () => {
    const { port, requests, reply } = fakePort();
    const client = createSolverClient(port);
    const inputs = new Float64Array([0.5]);
    const p = client.solvePose(1 as never, inputs);
    reply(requests[0]!.id, { q: new Float64Array(), status: {}, solveMs: 0 });
    await p;
    expect(inputs[0]).toBe(0.5);
  });

  it('rejects pending calls on dispose', async () => {
    const { port } = fakePort();
    const client = createSolverClient(port);
    const p = client.info();
    client.dispose();
    await expect(p).rejects.toThrow('disposed');
  });

  it('rejects a call that could not be sent, and carries on', async () => {
    const { port, requests, reply } = fakePort();
    const send = port.postMessage;
    const client = createSolverClient(port);
    port.postMessage = () => {
      throw new Error('could not be cloned');
    };
    const p = client.solvePose(1 as never, new Float64Array([1]));
    await expect(p).rejects.toThrow('not sent: could not be cloned');
    port.postMessage = send;
    // The channel is free again.
    const p2 = client.solvePose(1 as never, new Float64Array([2]));
    await Promise.resolve();
    expect(requests).toHaveLength(1);
    reply(requests[0]!.id, { q: new Float64Array(), status: {}, solveMs: 0 });
    await expect(p2).resolves.toBeDefined();
  });
});
