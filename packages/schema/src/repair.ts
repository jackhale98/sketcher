/**
 * Repairs for sketches an earlier version of the app saved in a state it then refused to open:
 * a reference left behind by a delete, a number that is not a number, a name grown past the
 * format's limit. Each repair drops or resets only the setting at fault, never the ink, and says
 * what it did. The result still has to pass validation.
 */
import type { RawDocument } from './migrate.ts';

type Raw = Record<string, unknown>;

const NAME_MAX = 100;
const LONG_NAME_MAX = 200;
const FULL_TURN = 2 * Math.PI;

const isObject = (v: unknown): v is Raw => !!v && typeof v === 'object' && !Array.isArray(v);
const list = (v: unknown): Raw[] => (Array.isArray(v) ? v.filter(isObject) : []);
/** Present, but not a usable number. NaN and the infinities become `null` once written as JSON. */
const badNumber = (o: Raw, k: string): boolean =>
  k in o && (o[k] === null || (typeof o[k] === 'number' && !Number.isFinite(o[k])));
const count = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`);
const nameOf = (o: Raw) =>
  typeof o.name === 'string' && o.name ? `“${[...o.name].slice(0, 40).join('')}”` : 'without a name';

/** A copy that shares the ink: strokes are never repaired, and may hold millions of numbers. */
function copy(doc: RawDocument): RawDocument {
  const deep = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(deep)
      : isObject(v)
        ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, deep(x)]))
        : v;
  const { sketch, ...rest } = doc;
  if (!isObject(sketch)) return deep(doc) as RawDocument;
  const { strokes, ...others } = sketch;
  return { ...(deep(rest) as Raw), sketch: { ...(deep(others) as Raw), strokes } };
}

/** Repair what can be repaired safely. The input is not modified; `repaired` is for people. */
export function repairDocument(raw: RawDocument): { doc: RawDocument; repaired: string[] } {
  const doc = copy(raw);
  const repaired: string[] = [];
  const sketch = isObject(doc.sketch) ? doc.sketch : {};
  const model = isObject(doc.model) ? doc.model : {};
  const primitives = list(sketch.primitives);
  const measurements = list(doc.measurements);

  // Names past the limit are cut.
  const cut = (o: Raw, key: string, max: number, what: string) => {
    const t = o[key];
    if (typeof t !== 'string') return;
    const chars = [...t];
    if (chars.length <= max) return;
    o[key] = chars.slice(0, max).join('').trimEnd();
    repaired.push(`${what} was too long and was cut to ${max} characters.`);
  };
  cut(doc, 'title', LONG_NAME_MAX, 'The title');
  for (const b of list(model.bodies)) {
    cut(b, 'name', NAME_MAX, 'The name of a part');
    for (const p of list(b.referencePoints)) cut(p, 'name', NAME_MAX, 'The name of a point');
  }
  for (const m of measurements) cut(m, 'name', NAME_MAX, 'The name of a measurement');
  for (const s of list(doc.studies)) cut(s, 'name', NAME_MAX, 'The name of a motion');
  for (const l of list(doc.layers)) cut(l, 'name', NAME_MAX, 'The name of a layer');
  for (const u of list(doc.underlays)) cut(u, 'name', LONG_NAME_MAX, 'The name of an image');

  // Links from shapes to the ink they were fitted to, where that ink was erased.
  const strokeIds = new Set(list(sketch.strokes).map((s) => s.id));
  let unlinked = 0;
  for (const p of primitives) {
    if (!Array.isArray(p.sourceStrokeIds)) continue;
    const kept = p.sourceStrokeIds.filter((id) => strokeIds.has(id));
    if (kept.length === p.sourceStrokeIds.length) continue;
    if (kept.length) p.sourceStrokeIds = kept;
    else delete p.sourceStrokeIds;
    unlinked++;
  }
  if (unlinked)
    repaired.push(
      `${count(unlinked, 'shape was', 'shapes were')} still linked to erased ink; the link was removed.`,
    );

  // An arc turned past a full turn is a full turn.
  let arcs = 0;
  for (const p of primitives) {
    const s = p.sweepAngle;
    if (typeof s !== 'number' || !Number.isFinite(s) || Math.abs(s) <= FULL_TURN) continue;
    p.sweepAngle = Math.sign(s) * FULL_TURN;
    arcs++;
  }
  if (arcs) repaired.push(`${count(arcs, 'arc was', 'arcs were')} longer than a full turn; now a full turn.`);

  let lengths = 0;
  for (const p of primitives) {
    if (!badNumber(p, 'typedLength')) continue;
    delete p.typedLength;
    lengths++;
  }
  if (lengths)
    repaired.push(`${count(lengths, 'typed length was', 'typed lengths were')} not a number; removed.`);

  // Images: placement numbers that are not numbers go back to their defaults.
  for (const u of list(doc.underlays)) {
    const t = u.transform;
    if (isObject(t)) {
      if (badNumber(t, 'theta')) {
        t.theta = 0;
        repaired.push(`The rotation of the image ${nameOf(u)} was not a number; set to 0.`);
      }
      const bad = ['x', 'y'].filter((k) => badNumber(t, k));
      for (const k of bad) t[k] = 0;
      if (bad.length)
        repaired.push(`The position of the image ${nameOf(u)} was not a number; moved to the origin.`);
    }
    if (badNumber(u, 'opacity')) {
      u.opacity = 1;
      repaired.push(`The opacity of the image ${nameOf(u)} was not a number; set to full.`);
    }
  }

  // Targets of measurements.
  for (const m of measurements) {
    if (!isObject(m.target)) continue;
    if (badNumber(m.target, 'value')) {
      delete m.target;
      repaired.push(`The target of the measurement ${nameOf(m)} was not a number; removed.`);
    } else if (badNumber(m.target, 'tolerance')) {
      delete m.target.tolerance;
      repaired.push(`The tolerance of the measurement ${nameOf(m)} was not a number; removed.`);
    }
  }

  // Joint limits that are not numbers are no limit.
  let limits = 0;
  for (const j of list(model.joints)) {
    const l = j.limits;
    if (!isObject(l)) continue;
    const bad = ['min', 'max'].filter((k) => badNumber(l, k));
    if (!bad.length) continue;
    for (const k of bad) delete l[k];
    if (!Object.keys(l).length) delete j.limits;
    limits++;
  }
  if (limits)
    repaired.push(
      `${count(limits, 'joint had a range limit', 'joints had range limits')} that was not a number; removed.`,
    );

  // A sweep or motion set up with a number that is not one cannot be played: it goes, with its
  // drive, and for a sweep the temporary joint made for it. Joints of the mechanism stay.
  const joints = list(model.joints);
  const drivers = list(model.drivers);
  const studies = list(doc.studies);
  const badJoint = new Set(
    joints
      .filter((j) => j.purpose === 'sweep' && (badNumber(j, 'axisAngle') || badNumber(j, 'relativeAngle')))
      .map((j) => j.id),
  );
  const goneDrivers = new Set<unknown>(
    drivers
      .filter(
        (d) =>
          badJoint.has(d.jointId) ||
          (isObject(d.law) && (badNumber(d.law, 'start') || badNumber(d.law, 'end'))),
      )
      .map((d) => d.id),
  );
  const goneStudies = new Set<unknown>();
  for (const s of studies) {
    const ids = Array.isArray(s.driverIds) ? s.driverIds : [];
    const badRange =
      Array.isArray(s.range) && s.range.some((x) => typeof x !== 'number' || !Number.isFinite(x));
    if (!badRange && !badNumber(s, 'steps') && !ids.some((d) => goneDrivers.has(d))) continue;
    goneStudies.add(s.id);
    for (const d of ids) goneDrivers.add(d);
    repaired.push(`The motion ${nameOf(s)} was set up with a value that was not a number; removed.`);
  }
  if (goneDrivers.size + goneStudies.size + badJoint.size) {
    const goneJoints = new Set<unknown>(badJoint);
    for (const j of joints)
      if (j.purpose === 'sweep' && drivers.some((d) => goneDrivers.has(d.id) && d.jointId === j.id))
        goneJoints.add(j.id);
    const without = (v: unknown, gone: Set<unknown>) =>
      Array.isArray(v) ? v.filter((x) => !isObject(x) || !gone.has(x.id)) : v;
    model.joints = without(model.joints, goneJoints);
    model.drivers = without(model.drivers, goneDrivers);
    doc.studies = without(doc.studies, goneStudies);
    if (!goneStudies.size) repaired.push('A drive was set up with a value that was not a number; removed.');
  }

  // Motions listing deleted measurements.
  const measurementIds = new Set(measurements.map((m) => m.id));
  let listed = 0;
  for (const s of list(doc.studies)) {
    if (!Array.isArray(s.measurementIds)) continue;
    const kept = s.measurementIds.filter((id) => measurementIds.has(id));
    if (kept.length === s.measurementIds.length) continue;
    s.measurementIds = kept;
    listed++;
  }
  if (listed)
    repaired.push(
      `${count(listed, 'motion', 'motions')} still listed deleted measurements; taken off the list.`,
    );

  // The saved view is only where the sheet was last looked at.
  if (isObject(doc.view)) {
    const c = isObject(doc.view.center) ? doc.view.center : {};
    if (badNumber(doc.view, 'zoom') || badNumber(c, 'x') || badNumber(c, 'y')) {
      delete doc.view;
      repaired.push('The saved view was not readable; the sheet opens at the origin.');
    }
  }
  return { doc, repaired };
}
