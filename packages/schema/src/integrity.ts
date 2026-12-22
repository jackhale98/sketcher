import type { Joint, Measurement, PointRef, ProjectDocument, Stroke } from './generated/project.ts';

export interface IntegrityIssue {
  /** JSON-pointer-like path to the offending value. */
  path: string;
  message: string;
}

export interface IntegrityReport {
  errors: IntegrityIssue[];
  /** Measurements whose references no longer resolve (plan §6.4): shown as broken, not removed. */
  brokenMeasurementIds: string[];
}

const SAMPLE_STRIDE = 4;

/** Coordinate each joint kind can be driven by (plan §9.2). Gear, belt, rack and fixed joints are not drivable. */
const DRIVABLE: Record<Joint['kind'], ReadonlyArray<'angle' | 'displacement'>> = {
  revolute: ['angle'],
  prismatic: ['displacement'],
  pinInSlot: ['displacement'],
  pinOnPath: ['displacement'],
  fixed: [],
  gear: [],
  belt: [],
  rackPinion: [],
  rope: [],
};

/**
 * Referential integrity for a schema-valid document (plan §8.5). Run after schema validation:
 * the input is assumed to have the schema's shape.
 */
export function checkIntegrity(doc: ProjectDocument): IntegrityReport {
  const errors: IntegrityIssue[] = [];
  const err = (path: string, message: string) => errors.push({ path, message });

  // Unique ids across every entity kind that carries one. This runs on every edit, over thousands
  // of strokes: paths are only put together once there is something to report.
  const ids = new Set<string>();
  let claimed = 0;
  const seen = new Map<string, string>();
  const claimAll = (xs: readonly { id: string }[]) => {
    for (const x of xs) ids.add(x.id);
    claimed += xs.length;
  };
  const claim = (id: string, path: string) => {
    const prev = seen.get(id);
    if (prev !== undefined) err(path, `duplicate id ${id} (also at ${prev})`);
    else seen.set(id, path);
  };

  const bodies = new Map(doc.model.bodies.map((b) => [b.id, b]));
  const bodyPoints = new Map<string, Set<string>>();
  for (const b of doc.model.bodies) bodyPoints.set(b.id, new Set(b.referencePoints.map((p) => p.id)));
  const lists: [string, readonly { id: string }[]][] = [
    ['/sketch/strokes', doc.sketch.strokes],
    ['/sketch/primitives', doc.sketch.primitives],
    ['/model/joints', doc.model.joints],
    ['/model/drivers', doc.model.drivers],
    ['/measurements', doc.measurements],
    ['/studies', doc.studies],
    ['/underlays', doc.underlays],
    ['/layers', doc.layers ?? []],
    ['/annotations', doc.annotations ?? []],
  ];
  claimAll(doc.model.bodies);
  for (const b of doc.model.bodies) claimAll(b.referencePoints);
  for (const [, xs] of lists) claimAll(xs);
  if (ids.size !== claimed) {
    doc.model.bodies.forEach((b, i) => {
      claim(b.id, `/model/bodies/${i}`);
      b.referencePoints.forEach((p, k) => claim(p.id, `/model/bodies/${i}/referencePoints/${k}`));
    });
    for (const [path, xs] of lists) xs.forEach((x, i) => claim(x.id, `${path}/${i}`));
  }

  const layerIds = new Set((doc.layers ?? []).map((l) => l.id));
  const onLayers = (path: string, xs: readonly { layerId?: string }[]) =>
    xs.forEach((x, i) => {
      if (x.layerId !== undefined && !layerIds.has(x.layerId))
        err(`${path}/${i}/layerId`, `unknown layer ${x.layerId}`);
    });
  onLayers('/sketch/strokes', doc.sketch.strokes);
  onLayers('/sketch/primitives', doc.sketch.primitives);
  onLayers('/annotations', doc.annotations ?? []);
  (doc.annotations ?? []).forEach((a, i) => {
    if (a.ownerBodyId !== undefined && !bodies.has(a.ownerBodyId))
      err(`/annotations/${i}/ownerBodyId`, `unknown body ${a.ownerBodyId}`);
  });

  if (!bodies.has(doc.model.groundBodyId)) {
    err('/model/groundBodyId', `ground body ${doc.model.groundBodyId} is not in model.bodies`);
  }

  // Few sketches refer to strokes by id; the index is built when one does.
  let strokeIndex: Map<string, Stroke> | null = null;
  const strokeById = (id: string) =>
    (strokeIndex ??= new Map(doc.sketch.strokes.map((s) => [s.id, s]))).get(id);
  const primitives = new Map(doc.sketch.primitives.map((p) => [p.id, p]));
  doc.sketch.strokes.forEach((s, i) => {
    if (s.samples.length % SAMPLE_STRIDE !== 0) {
      err(
        `/sketch/strokes/${i}/samples`,
        `sample count ${s.samples.length} is not a multiple of ${SAMPLE_STRIDE}`,
      );
    }
    if (s.ownerBodyId !== undefined && !bodies.has(s.ownerBodyId)) {
      err(`/sketch/strokes/${i}/ownerBodyId`, `unknown body ${s.ownerBodyId}`);
    }
  });
  doc.sketch.primitives.forEach((p, i) => {
    if (p.ownerBodyId !== undefined && !bodies.has(p.ownerBodyId)) {
      err(`/sketch/primitives/${i}/ownerBodyId`, `unknown body ${p.ownerBodyId}`);
    }
    p.sourceStrokeIds?.forEach((sid, k) => {
      if (!strokeById(sid)) err(`/sketch/primitives/${i}/sourceStrokeIds/${k}`, `unknown stroke ${sid}`);
    });
  });

  const needPoint = (path: string, bodyId: string, pointId: string, role: string) => {
    if (!bodyPoints.get(bodyId)?.has(pointId)) {
      err(path, `${role} ${pointId} is not a reference point of body ${bodyId}`);
    }
  };
  const joints = new Map(doc.model.joints.map((j) => [j.id, j]));
  doc.model.joints.forEach((j, i) => {
    const p = `/model/joints/${i}`;
    for (const side of ['bodyA', 'bodyB'] as const) {
      if (!bodies.has(j[side])) err(`${p}/${side}`, `unknown body ${j[side]}`);
    }
    if (j.bodyA === j.bodyB && j.kind !== 'rope') err(p, 'joint connects a body to itself');
    switch (j.kind) {
      case 'revolute':
      case 'prismatic':
      case 'fixed':
        needPoint(`${p}/pointA`, j.bodyA, j.pointA, 'pointA');
        needPoint(`${p}/pointB`, j.bodyB, j.pointB, 'pointB');
        break;
      case 'pinInSlot':
        needPoint(`${p}/pin`, j.bodyB, j.pin, 'pin');
        needPoint(`${p}/slotStart`, j.bodyA, j.slotStart, 'slotStart');
        needPoint(`${p}/slotEnd`, j.bodyA, j.slotEnd, 'slotEnd');
        break;
      case 'pinOnPath': {
        needPoint(`${p}/pin`, j.bodyB, j.pin, 'pin');
        // Path geometry belongs to bodyA (loose geometry when bodyA is ground). ADR-013.
        const owner = (o: string | undefined) =>
          o === j.bodyA || (o === undefined && j.bodyA === doc.model.groundBodyId);
        if ('strokeId' in j.path) {
          const s = strokeById(j.path.strokeId);
          if (!s) err(`${p}/path/strokeId`, `unknown stroke ${j.path.strokeId}`);
          else if (!owner(s.ownerBodyId))
            err(`${p}/path/strokeId`, `stroke ${s.id} does not belong to body ${j.bodyA}`);
        } else {
          const ids = j.path.primitiveIds;
          if (new Set(ids).size !== ids.length)
            err(`${p}/path/primitiveIds`, 'a primitive appears twice in the path');
          ids.forEach((id, k) => {
            const q = primitives.get(id);
            const at = `${p}/path/primitiveIds/${k}`;
            if (!q) err(at, `unknown primitive ${id}`);
            else if (q.kind === 'point') err(at, `primitive ${id} is a point, not a path`);
            else if (q.kind === 'circle' && ids.length > 1) err(at, 'a circle can only be a path on its own');
            else if (!owner(q.ownerBodyId)) err(at, `primitive ${id} does not belong to body ${j.bodyA}`);
          });
        }
        break;
      }
      case 'rope': {
        const last = j.stops.length - 1;
        if (j.stops[0]!.body !== j.bodyA) err(`${p}/bodyA`, "bodyA is not the first stop's body");
        if (j.stops[last]!.body !== j.bodyB) err(`${p}/bodyB`, "bodyB is not the last stop's body");
        j.stops.forEach((st, k) => {
          const at = `${p}/stops/${k}`;
          if (!bodies.has(st.body)) err(`${at}/body`, `unknown body ${st.body}`);
          if (st.drum && k !== 0 && k !== last) err(`${at}/drum`, 'only an end of a rope can wind on a drum');
          if (st.drum && st.radius <= 0) err(`${at}/radius`, 'a drum needs a positive radius');
          if (st.primitiveId !== undefined) {
            const q = primitives.get(st.primitiveId);
            const owned = (o: string | undefined) =>
              o === st.body || (o === undefined && st.body === doc.model.groundBodyId);
            if (!q) err(`${at}/primitiveId`, `unknown primitive ${st.primitiveId}`);
            else if (q.kind !== 'circle') err(`${at}/primitiveId`, `primitive ${q.id} is not a circle`);
            else if (!owned(q.ownerBodyId))
              err(`${at}/primitiveId`, `circle ${q.id} does not belong to body ${st.body}`);
          }
        });
        break;
      }
      case 'gear':
      case 'belt':
      case 'rackPinion':
        break;
    }
    if (j.limits?.min !== undefined && j.limits.max !== undefined && j.limits.min > j.limits.max) {
      err(`${p}/limits`, 'limits.min is greater than limits.max');
    }
  });

  const driven = new Set<string>();
  const driverIds = new Set(doc.model.drivers.map((d) => d.id));
  doc.model.drivers.forEach((d, i) => {
    const p = `/model/drivers/${i}`;
    const j = joints.get(d.jointId);
    if (!j) {
      err(`${p}/jointId`, `unknown joint ${d.jointId}`);
      return;
    }
    if (!DRIVABLE[j.kind].includes(d.coordinate)) {
      err(`${p}/coordinate`, `a ${j.kind} joint cannot be driven by ${d.coordinate}`);
    }
    if (driven.has(d.jointId)) err(`${p}/jointId`, `joint ${d.jointId} already has a driver`);
    driven.add(d.jointId);
    if (d.purpose !== j.purpose)
      err(`${p}/purpose`, `driver purpose ${d.purpose} differs from its joint's (${j.purpose})`);
  });

  const measurementIds = new Set(doc.measurements.map((m) => m.id));
  doc.studies.forEach((s, i) => {
    s.driverIds.forEach((id, k) => {
      if (!driverIds.has(id)) err(`/studies/${i}/driverIds/${k}`, `unknown driver ${id}`);
    });
    s.measurementIds.forEach((id, k) => {
      if (!measurementIds.has(id)) err(`/studies/${i}/measurementIds/${k}`, `unknown measurement ${id}`);
    });
  });

  // Measurements may dangle: report as broken (plan §6.4, §8.5).
  const pointResolves = (r: PointRef): boolean => {
    switch (r.kind) {
      case 'world':
        return true;
      case 'bodyPoint':
        return bodyPoints.get(r.bodyId)?.has(r.pointId) ?? false;
      case 'primitivePoint': {
        const prim = primitives.get(r.primitiveId);
        if (!prim) return false;
        const roles: Record<string, string[]> = {
          point: ['at'],
          segment: ['start', 'end', 'mid'],
          circle: ['center'],
          arc: ['center', 'start', 'end', 'mid'],
          polyline: ['start', 'end'],
        };
        return roles[prim.kind]?.includes(r.role) ?? false;
      }
    }
  };
  const lineResolves = (primitiveId: string) => primitives.get(primitiveId)?.kind === 'segment';
  const refResolves = (r: PointRef | { kind: 'segment'; primitiveId: string }) =>
    r.kind === 'segment' ? lineResolves(r.primitiveId) : pointResolves(r);
  const measurementResolves = (m: Measurement): boolean => {
    switch (m.kind) {
      case 'distance':
        return pointResolves(m.from) && refResolves(m.to);
      case 'delta':
        return pointResolves(m.from) && pointResolves(m.to);
      case 'angle':
        return m.between.kind === 'lines'
          ? lineResolves(m.between.lineA.primitiveId) && lineResolves(m.between.lineB.primitiveId)
          : pointResolves(m.between.vertex) && pointResolves(m.between.armA) && pointResolves(m.between.armB);
      case 'position':
        return pointResolves(m.point);
      case 'clearance':
        return bodies.has(m.bodyA) && bodies.has(m.bodyB) && m.bodyA !== m.bodyB;
    }
  };
  const brokenMeasurementIds = doc.measurements.filter((m) => !measurementResolves(m)).map((m) => m.id);

  return { errors, brokenMeasurementIds };
}
