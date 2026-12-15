#!/usr/bin/env python3
"""Generate the path-joint fixtures (ADR-013) in fixtures/mechanisms/.

Run: python3 scripts/gen_path_fixtures.py   (needs numpy; build-time only)

Expected values never come from the Rust solver. Poses are written as closed functions of the
driver inputs: the path point and direction come from their own definitions here (line and arc
geometry; Hermite cubics with numpy's Gauss-Legendre nodes for their lengths); the part's pose is
"pin on the path, angle fixed or along the path". Velocities and accelerations are derivatives of
those pose functions along the input direction: first derivatives by complex step (exact to
rounding), second derivatives by 5-point central differences of those (no constraint equations,
no Jacobians). Samples are kept away from segment joins, where higher derivatives jump.

Format: as scripts/gen_mechanism_fixtures.py. q layout: x, y, theta per moving body in model
order, then one path coordinate s (metres along the path) per path joint.
"""
import json
import math
import pathlib

import numpy as np

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "fixtures" / "mechanisms"
UNITS = "SI: metres, radians, CCW positive, world frame x right / y up"
LAYOUT = "per moving body in model order: x, y, theta; then s per path joint (and their s-derivatives)"
TOL = {"position": 1e-9, "angle": 1e-9, "velocity": 1e-8, "acceleration": 1e-7}
CS = 1e-30  # complex step for first derivatives
H2 = 2e-5  # step for second derivatives (input units)


def rot(t, p):
    c, s = np.cos(t), np.sin(t)
    return np.array([c * p[0] - s * p[1], s * p[0] + c * p[1]])


def near(phi, ref):
    """phi shifted by whole turns to the branch nearest ref (complex-safe: shift is real)."""
    return phi + 2 * math.pi * round((ref - np.real(phi)) / (2 * math.pi))


def wrap(a):
    return (a + math.pi) % (2 * math.pi) - math.pi


# ------------------------------------------------------------------ independent path evaluation

GL_X, GL_W = np.polynomial.legendre.leggauss(8)


def hermite(seg, u):
    p0, p1, t0, t1 = (np.array(seg[k]) for k in ("p0", "p1", "t0", "t1"))
    return (2 * u**3 - 3 * u**2 + 1) * p0 + (u**3 - 2 * u**2 + u) * t0 + (-2 * u**3 + 3 * u**2) * p1 + (u**3 - u**2) * t1


def hermite_du(seg, u):
    p0, p1, t0, t1 = (np.array(seg[k]) for k in ("p0", "p1", "t0", "t1"))
    return (6 * u**2 - 6 * u) * p0 + (3 * u**2 - 4 * u + 1) * t0 + (-6 * u**2 + 6 * u) * p1 + (3 * u**2 - 2 * u) * t1


def seg_length(seg):
    if seg["kind"] == "line":
        return float(np.linalg.norm(np.subtract(seg["b"], seg["a"])))
    if seg["kind"] == "arc":
        return seg["radius"] * abs(seg["sweep"])
    u = (GL_X + 1) / 2
    return float(sum(w / 2 * np.linalg.norm(hermite_du(seg, x)) for x, w in zip(u, GL_W)))


class PathPy:
    """Point and (unwrapped) direction at distance s; straight continuation past open ends."""

    def __init__(self, segs, closed=False):
        self.segs, self.closed = segs, closed
        self.lens = [seg_length(s) for s in segs]
        self.starts = list(np.cumsum([0.0] + self.lens[:-1]))
        self.total = sum(self.lens)
        self.joins = self.starts[1:]

    def local(self, i, t, phi_ref):
        """Point and direction at distance t into segment i (t may be complex)."""
        seg, ln = self.segs[i], self.lens[i]
        if seg["kind"] == "line":
            a, b = np.array(seg["a"]), np.array(seg["b"])
            e = (b - a) / ln
            return a + e * t, near(math.atan2(e[1], e[0]), phi_ref)
        if seg["kind"] == "arc":
            sg = math.copysign(1.0, seg["sweep"])
            ang = seg["start"] + sg * t / seg["radius"]
            c = np.array(seg["center"]) + seg["radius"] * np.array([np.cos(ang), np.sin(ang)])
            return c, near(ang + sg * math.pi / 2, phi_ref)
        u = t / ln
        d = hermite_du(seg, u)
        # Angle of d measured from the reference direction (small near the evaluation point).
        r = (math.cos(phi_ref), math.sin(phi_ref))
        return hermite(seg, u), phi_ref + np.arctan((r[0] * d[1] - r[1] * d[0]) / (r[0] * d[0] + r[1] * d[1]))

    def at(self, s, phi_ref):
        """Point and direction at s (complex allowed); direction on the branch nearest phi_ref."""
        if self.closed:
            s = s - self.total * math.floor(np.real(s) / self.total)
        if not self.closed and np.real(s) > self.total:
            c, phi = self.at(self.total, phi_ref)
            return c + (s - self.total) * np.array([math.cos(phi), math.sin(phi)]), phi
        if not self.closed and np.real(s) < 0:
            c, phi = self.at(0.0, phi_ref)
            return c + s * np.array([math.cos(phi), math.sin(phi)]), phi
        i = max(k for k in range(len(self.segs)) if self.starts[k] <= np.real(s))
        return self.local(i, s - self.starts[i], phi_ref)

    def near_join(self, s, margin):
        pts = list(self.joins) + ([] if self.closed else [0.0, self.total])
        if self.closed:
            pts += [0.0]
            s = s % self.total
        return any(abs(s - j) < margin for j in pts)


def derivs(f):
    """First and second derivative at 0 of f: R -> R^n. f must accept complex arguments."""
    g = lambda t: np.imag(np.array(f(t + 1j * CS), dtype=complex)) / CS  # f'(t), complex step
    d2 = (-g(2 * H2) + 8 * g(H2) - 8 * g(-H2) + g(-2 * H2)) / (12 * H2)
    return [float(v) for v in g(0.0)], [float(v) for v in d2]


def write(name, data):
    path = OUT / f"{name}.json"
    path.write_text(json.dumps(data, indent=1) + "\n")
    print(f"wrote {path.relative_to(ROOT)}")


def sweep_pose(path, pin, rel, orientation, s, phi_ref):
    """Pose of a part whose pin is at s on a ground path (ground at the origin, angle 0)."""
    c, phi = path.at(s, phi_ref)
    th = rel + (phi if orientation == "tangent" else 0.0)
    p = c - rot(th, pin)
    return [p[0], p[1], th, s], float(np.real(phi))


def single_sweep(name, description, segs, pin, rel, orientation, cases_spec, closed=False):
    path = PathPy(segs, closed)
    cases = []
    for cname, inputs, limit_end in cases_spec:
        expected, phi_ref = [], None
        for u in inputs:
            assert not path.near_join(u, 3 * H2), f"{name}: sample {u} too close to a join"
            phi_ref = path.at(u, 0.0)[1] if phi_ref is None else phi_ref
            q, phi_ref = sweep_pose(path, pin, rel, orientation, u, phi_ref)
            q = [float(np.real(v)) for v in q]
            ref = phi_ref
            qd, qdd = derivs(lambda t: sweep_pose(path, pin, rel, orientation, u + t, ref)[0])
            code = 1 if (limit_end and (u > path.total + 1e-9 or u < -1e-9)) else 0
            expected.append({"code": code, "q": q, "qd": qd, "qdd": qdd})
        q0 = expected[0]["q"]
        start = [q0[0] + 0.0012, q0[1] - 0.0009, q0[2] + 0.03, q0[3] + 0.0007]
        cases.append({"name": cname, "start": start, "stopOnLimit": False,
                      "inputs": [[u] for u in inputs], "inputRates": [[1.0]] * len(inputs),
                      "inputAccels": [[0.0]] * len(inputs), "expected": expected, "expectStop": None})
    q0 = cases[0]["expected"][0]["q"]
    model = {
        "ground": {"id": "ground", "pose": {"x": 0.0, "y": 0.0, "theta": 0.0}},
        "bodies": [{"id": "part", "pose": {"x": q0[0] + 0.002, "y": q0[1] + 0.001, "theta": q0[2] + 0.02}}],
        "joints": [{"kind": "pinOnPath", "id": "j-path", "bodyA": "ground", "bodyB": "part",
                    "path": {"segments": segs, "closed": closed}, "pin": list(pin),
                    "orientation": orientation, "relativeAngle": rel}],
        "drivers": [{"id": "d-path", "jointId": "j-path", "coordinate": "displacement"}],
    }
    write(name, {"name": name, "description": description,
                 "source": "pose as a closed function of s (path geometry evaluated independently); "
                           "rates by 5-point differences along the input",
                 "units": UNITS, "qLayout": LAYOUT, "tolerances": TOL, "model": model, "cases": cases,
                 "checks": {"pathLength": path.total}})


def line_arc():
    segs = [{"kind": "line", "a": [0.0, 0.0], "b": [0.04, 0.0]},
            {"kind": "arc", "center": [0.04, 0.02], "radius": 0.02, "start": -math.pi / 2, "sweep": math.pi / 2}]
    total = 0.04 + 0.01 * math.pi
    full = [total * (0.01 + 0.98 * k / 40) for k in range(41)]
    full = [u for u in full if not PathPy(segs).near_join(u, 3 * H2)]
    over = [total * (0.5 + 0.7 * k / 20) for k in range(21)]  # runs 20 % past the end
    single_sweep(
        "path-sweep-line-arc-tangent",
        "A part follows a 40 mm line then a quarter arc (r 20 mm) on ground, turning with the path "
        "(tangent orientation, pin off-centre). Second case drives 20 % past the end: those samples "
        "continue straight along the end tangent and are code 1 (range limit).",
        segs, (0.005, -0.003), 0.25, "tangent",
        [("full-path", full, True), ("overrun", over, True)])


def cubic_chain():
    segs = [{"kind": "cubic", "p0": [0.0, 0.0], "p1": [0.03, 0.012], "t0": [0.03, -0.01], "t1": [0.03, 0.02]},
            {"kind": "cubic", "p0": [0.03, 0.012], "p1": [0.05, 0.045], "t0": [0.024, 0.016], "t1": [-0.005, 0.04]}]
    path = PathPy(segs)
    inputs = [path.total * (0.02 + 0.96 * k / 30) for k in range(31)]
    inputs = [u for u in inputs if not path.near_join(u, 3 * H2)]
    single_sweep(
        "path-sweep-cubic-tangent",
        "A part follows two smoothly joined Hermite cubics (the shape a smoothed freehand stroke "
        "becomes), turning with the path. Checks cubic lengths, the near-arc-length parameter and "
        "the unwrapped direction.",
        segs, (0.004, 0.002), 0.0, "tangent", [("along-cubics", inputs, True)])
    single_sweep(
        "path-sweep-cubic-fixed",
        "The same cubic path with fixed orientation: the part translates only.",
        segs, (0.004, 0.002), 0.6, "fixed", [("along-cubics", inputs, True)])


def disc_closed_path():
    """Disc D turns about the ground origin (driver 1, angle); part F rides a closed circle on
    the disc (driver 2, s past one lap), fixed orientation relative to D."""
    segs = [{"kind": "arc", "center": [0.03, 0.0], "radius": 0.01, "start": 0.0, "sweep": 2 * math.pi}]
    path = PathPy(segs, closed=True)
    pin, rel = (0.002, 0.001), 0.1
    n = 37
    a_rate, s_rate = 1.2, 1.5 * path.total  # inputs are linear in a parameter t ∈ [0, 1]
    ts = [k / (n - 1) for k in range(n)]

    def pose(t):
        a, s = a_rate * t, s_rate * t
        c, _ = path.at(s, 0.0)
        th = a + rel
        p = rot(a, c) - rot(th, pin)
        return [0.0 * t, 0.0 * t, a, p[0], p[1], th, s]

    expected = []
    for t in ts:
        qd, qdd = derivs(lambda h: pose(t + h))
        expected.append({"code": 0, "q": [float(np.real(v)) for v in pose(t)], "qd": qd, "qdd": qdd})
    q0 = expected[0]["q"]
    start = [0.0, 0.0, 0.02, q0[3] + 0.001, q0[4] - 0.001, q0[5] + 0.02, q0[6] + 0.0005]
    model = {
        "ground": {"id": "ground", "pose": {"x": 0.0, "y": 0.0, "theta": 0.0}},
        "bodies": [{"id": "disc", "pose": {"x": 0.0, "y": 0.0, "theta": 0.0}},
                   {"id": "rider", "pose": {"x": q0[3], "y": q0[4], "theta": q0[5]}}],
        "joints": [{"kind": "revolute", "id": "j-disc", "bodyA": "ground", "bodyB": "disc",
                    "pointA": [0.0, 0.0], "pointB": [0.0, 0.0]},
                   {"kind": "pinOnPath", "id": "j-path", "bodyA": "disc", "bodyB": "rider",
                    "path": {"segments": segs, "closed": True}, "pin": list(pin),
                    "orientation": "fixed", "relativeAngle": rel}],
        "drivers": [{"id": "d-disc", "jointId": "j-disc", "coordinate": "angle"},
                    {"id": "d-path", "jointId": "j-path", "coordinate": "displacement"}],
    }
    write("path-on-turning-disc-closed", {
        "name": "path-on-turning-disc-closed",
        "description": "A disc turns 1.2 rad about the ground origin while a part rides a closed 10 mm "
                       "circle drawn on the disc for 1.5 laps (the coordinate wraps; a closed path has no "
                       "limits). The path belongs to a moving body.",
        "source": "pose as a closed function of the inputs; rates by 5-point differences along the input",
        "units": UNITS, "qLayout": LAYOUT, "tolerances": TOL, "model": model,
        "cases": [{"name": "lap-and-a-half", "start": start, "stopOnLimit": False,
                   "inputs": [[a_rate * t, s_rate * t] for t in ts],
                   "inputRates": [[a_rate, s_rate]] * n, "inputAccels": [[0.0, 0.0]] * n,
                   "expected": expected, "expectStop": None}],
        "checks": {"pathLength": path.total},
    })


def slotted_lever():
    """A driven crank's pin runs in a curved (arc) slot on a lever pivoted at the origin; the pin
    turns freely in the slot (orientation 'free'). Closed form for the lever angle: with v the
    pin position and c0, rho the slot centre and radius in the lever frame,
    |v - R(theta_L) c0| = rho  =>  theta_L = angle(v) - angle(c0) - acos(k / (|v||c0|)),
    k = (|v|^2 + |c0|^2 - rho^2) / 2 (the branch is the one the model starts on)."""
    P, rc = np.array([0.06, 0.0]), 0.02
    c0, rho = np.array([0.03, 0.05]), 0.03
    th0, th1 = 0.3, 1.5
    n = 41
    ts = [k / (n - 1) for k in range(n)]

    def ang(v, ref):
        """Angle of vector v on the branch near ref (complex-safe)."""
        r = (math.cos(ref), math.sin(ref))
        return ref + np.arctan((r[0] * v[1] - r[1] * v[0]) / (r[0] * v[0] + r[1] * v[1]))

    a_c0 = math.atan2(c0[1], c0[0])

    def pose(t, refs):
        thc = th0 + (th1 - th0) * t
        v = P + rc * np.array([np.cos(thc), np.sin(thc)])
        nv = np.sqrt(v[0] ** 2 + v[1] ** 2)
        k = (nv**2 + c0 @ c0 - rho**2) / 2
        thl = ang(v, refs[0]) - a_c0 - np.arccos(k / (nv * math.sqrt(c0 @ c0)))
        w = rot(-thl, v) - c0  # pin relative to the slot centre, lever frame
        alpha = ang(w, refs[1])
        return [0.0 * t, 0.0 * t, thl, P[0] + 0.0 * t, P[1] + 0.0 * t, thc, alpha], alpha

    # Branch references by continuation, then the arc chosen to cover the pin's travel.
    raw = []
    prev = None
    for t in ts:
        thc = th0 + (th1 - th0) * t
        v = P + rc * np.array([math.cos(thc), math.sin(thc)])
        # Seed both references with the real angles (the helper unwraps only within ±90°).
        thl = float(np.real(pose(t, [math.atan2(v[1], v[0]), 0.0])[0][2]))
        w = rot(-thl, v) - c0
        a = math.atan2(float(np.real(w[1])), float(np.real(w[0])))
        if prev is not None:
            a = prev + wrap(a - prev)
        prev = a
        refs = [math.atan2(v[1], v[0]), a]
        q, alpha = pose(t, refs)
        q = [float(np.real(x)) for x in q]
        raw.append((t, list(refs), q))
    alphas = [q[6] for _, _, q in raw]
    start = min(alphas) - 0.3
    sweep = max(alphas) - min(alphas) + 0.6
    segs = [{"kind": "arc", "center": list(c0), "radius": rho, "start": start, "sweep": sweep}]
    expected = []
    for t, refs, q in raw:
        f = lambda h, r=refs: (lambda qq: qq[:6] + [(qq[6] - start) * rho])(pose(t + h, r)[0])
        qd, qdd = derivs(f)
        expected.append({"code": 0, "q": q[:6] + [(q[6] - start) * rho], "qd": qd, "qdd": qdd})
    q0 = expected[0]["q"]
    start_guess = [0.0, 0.0, q0[2] + 0.03, P[0], P[1], q0[5] + 0.02, q0[6] + 0.001]
    model = {
        "ground": {"id": "ground", "pose": {"x": 0.0, "y": 0.0, "theta": 0.0}},
        "bodies": [{"id": "lever", "pose": {"x": 0.0, "y": 0.0, "theta": q0[2]}},
                   {"id": "crank", "pose": {"x": P[0], "y": P[1], "theta": q0[5]}}],
        "joints": [{"kind": "revolute", "id": "j-lever", "bodyA": "ground", "bodyB": "lever",
                    "pointA": [0.0, 0.0], "pointB": [0.0, 0.0]},
                   {"kind": "revolute", "id": "j-crank", "bodyA": "ground", "bodyB": "crank",
                    "pointA": list(P), "pointB": [0.0, 0.0]},
                   {"kind": "pinOnPath", "id": "j-slot", "bodyA": "lever", "bodyB": "crank",
                    "path": {"segments": segs, "closed": False}, "pin": [rc, 0.0],
                    "orientation": "free", "relativeAngle": 0.0}],
        "drivers": [{"id": "d-crank", "jointId": "j-crank", "coordinate": "angle"}],
    }
    write("path-curved-slot-lever", {
        "name": "path-curved-slot-lever",
        "description": "A crank (20 mm, pivot at (60, 0) mm) drives a lever pivoted at the origin through "
                       "a pin running in a 30 mm-radius arc slot on the lever. The pin turns freely in the "
                       "slot (path joint, orientation 'free'). Crank 0.3 to 1.5 rad.",
        "source": "closed-form lever angle (circle intersection); rates by complex step and differences",
        "units": UNITS, "qLayout": LAYOUT, "tolerances": TOL, "model": model,
        "cases": [{"name": "crank-sweep", "start": start_guess, "stopOnLimit": False,
                   "inputs": [[th0 + (th1 - th0) * t] for t in ts],
                   "inputRates": [[th1 - th0]] * n, "inputAccels": [[0.0]] * n,
                   "expected": expected, "expectStop": None}],
        "checks": {},
    })


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    line_arc()
    cubic_chain()
    disc_closed_path()
    slotted_lever()


if __name__ == "__main__":
    main()
