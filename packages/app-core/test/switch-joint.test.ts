import { describe, expect, it } from 'vitest';
import type { Primitive } from '@mechsketch/schema';
import { deletionClosure, makePartCommand } from '../src/bodies.ts';
import { applyCommand, type Command } from '../src/commands.ts';
import { ulid } from '../src/ids.ts';
import { createDriveCommand } from '../src/mechanism.ts';
import { beltJointCommand, jointSwitches, pinJointCommand, switchJointCommand } from '../src/joints.ts';
import { docWith, expectValid } from './helpers.ts';

describe('switch a joint’s kind in place', () => {
  it('pin ↔ weld keeps the id and points; the weld holds the current angle', () => {
    const seg: Primitive = { kind: 'segment', id: ulid(), start: { x: 0, y: 0 }, end: { x: 0.03, y: 0 } };
    let doc = docWith([], [seg]);
    const P = makePartCommand(doc, [seg.id])!;
    doc = applyCommand(doc, P.command).doc;
    const pin = pinJointCommand(doc, {
      kind: 'revolute',
      a: doc.model.groundBodyId,
      b: P.bodyId,
      at: { x: 0, y: 0 },
    });
    doc = applyCommand(doc, pin.command).doc;
    const j = doc.model.joints.find((x) => x.id === pin.jointId)!;
    expect(jointSwitches(j)).toEqual(['weld']);
    const welded = applyCommand(doc, switchJointCommand(doc, j.id, 'weld')).doc;
    expectValid(welded);
    const w = welded.model.joints.find((x) => x.id === j.id)!;
    expect(w.kind).toBe('fixed');
    if (w.kind !== 'fixed' || j.kind !== 'revolute') return;
    expect([w.pointA, w.pointB]).toEqual([j.pointA, j.pointB]);
    expect(w.relativeAngle).toBeCloseTo(0, 12);
    const back = applyCommand(welded, switchJointCommand(welded, j.id, 'pin')).doc;
    expect(back.model.joints.find((x) => x.id === j.id)).toEqual(j);
    expect(() => switchJointCommand(doc, j.id, 'belt')).toThrow();
  });

  it('an open belt becomes crossed from where the pulleys are now', () => {
    const a: Primitive = { kind: 'circle', id: ulid(), center: { x: 0, y: 0 }, radius: 0.02 };
    const b: Primitive = { kind: 'circle', id: ulid(), center: { x: 0.1, y: 0 }, radius: 0.01 };
    let doc = docWith([], [a, b]);
    const run = (c: Command) => (doc = applyCommand(doc, c).doc);
    run(makePartCommand(doc, [a.id])!.command);
    run(makePartCommand(doc, [b.id])!.command);
    const belt = beltJointCommand(doc, { circleA: a.id, circleB: b.id, crossed: false });
    run(belt.command);
    const j = doc.model.joints.find((x) => x.id === belt.jointId)!;
    expect(jointSwitches(j)).toEqual(['crossed']);
    run(switchJointCommand(doc, j.id, 'crossed'));
    expectValid(doc);
    const c = doc.model.joints.find((x) => x.id === j.id)!;
    expect(c.kind === 'belt' && c.crossed).toBe(true);
    expect(jointSwitches(c)).toEqual(['belt']);
  });
});

describe('welding a driven pin', () => {
  it('is refused with the reason; once the drive is gone it works', () => {
    const bar: Primitive = { kind: 'segment', id: ulid(), start: { x: 0, y: 0 }, end: { x: 0.03, y: 0 } };
    let doc = docWith([], [bar]);
    const run = (c: Command) => (doc = applyCommand(doc, c).doc);
    const P = makePartCommand(doc, [bar.id])!;
    run(P.command);
    const g = doc.model.groundBodyId;
    const pin = pinJointCommand(doc, { kind: 'revolute', a: g, b: P.bodyId, at: { x: 0, y: 0 } });
    run(pin.command);
    const drive = createDriveCommand(doc, { jointId: pin.jointId });
    if (typeof drive === 'string') throw new Error(drive);
    run(drive.command);
    expect(() => switchJointCommand(doc, pin.jointId, 'weld')).toThrow(/driven/);
    run({ type: 'remove', ids: [...deletionClosure(doc, [doc.model.drivers[0]!.id])] });
    run(switchJointCommand(doc, pin.jointId, 'weld'));
    expectValid(doc);
  });
});
