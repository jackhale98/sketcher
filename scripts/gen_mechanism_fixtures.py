#!/usr/bin/env python3
"""Generate the M3 mechanism fixtures (plan §9.10) in fixtures/mechanisms/.

Run: python3 scripts/gen_mechanism_fixtures.py   (needs numpy and scipy; build-time only)

Expected values never come from the Rust solver. They come from formulations independent of
its absolute-coordinate equations:
  - closed forms (slider-crank, gears, quick-return, change-point four-bar, parallel cranks);
  - vector-loop (complex number) velocity and acceleration equations, solved here;
  - for the compound gripper, which has no closed form, the loop-closure equations in link
    angles solved with scipy at 1e-15, velocities by implicit differentiation with a
    complex-step Jacobian, and accelerations by a 5-point difference of those velocities.

Common format (see crates/kinematics-core/tests/fixtures.rs):
  model         SolverModel (docs/architecture/solver-api.md)
  cases[]       { name, start, stopOnLimit, inputs[][], inputRates[][], inputAccels[][],
                  expected[] {code, q, qd, qdd}, expectStop }
                code 0 valid, 1 limit violated, 2 not solved (sampling must have stopped)
  tolerances    position (m) and angle (rad) absolute; velocity and acceleration relative to
                max(1, |expected|), since rates scale with 1/length^k and the solved pose itself
                carries the position tolerance
  checks        fixture-specific expectations (documented per fixture)
"""
import cmath
import json
import math
import pathlib

import numpy as np
from scipy.optimize import fsolve

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "fixtures" / "mechanisms"
UNITS = "SI: metres, radians, CCW positive, world frame x right / y up"
LAYOUT = "per moving body in model order: x, y, theta (and their s-derivatives for qd, qdd)"
TIGHT = {"position": 1e-9, "angle": 1e-9, "velocity": 1e-8, "acceleration": 1e-7}


def rev(id_, a, b, pa, pb, limits=None):
    j = {"kind": "revolute", "id": id_, "bodyA": a, "bodyB": b, "pointA": list(pa), "pointB": list(pb)}
    if limits:
        j["limits"] = limits
    return j


def body(id_, q):
    return {"id": id_, "pose": {"x": q[0], "y": q[1], "theta": q[2]}}


def rough(q, scale=1.0):
    """A sketch-like start: each body off by ~1–2 mm and ~2°, deterministic."""
    out = list(q)
    for i in range(len(q) // 3):
        out[3 * i] += scale * 0.0015 * math.cos(1.7 * i + 0.3)
        out[3 * i + 1] += scale * 0.0012 * math.sin(2.3 * i + 0.1)
        out[3 * i + 2] += scale * 0.035 * math.cos(0.9 * i + 0.5)
    return out


def c2(z):
    return [z.real, z.imag]


def write(name, data):
    path = OUT / f"{name}.json"
    path.write_text(json.dumps(data, indent=1) + "\n")
    print(f"wrote {path.relative_to(ROOT)}")


def case(name, start, inputs, rates, accels, expected, stop_on_limit=False, expect_stop=None):
    return {
        "name": name,
        "start": start,
        "stopOnLimit": stop_on_limit,
        "inputs": [[u] for u in inputs],
        "inputRates": [[r] for r in rates],
        "inputAccels": [[a] for a in accels],
        "expected": expected,
        "expectStop": expect_stop,
    }


# ---------------------------------------------------------------- four-bar (vector loop)

def four_bar(A, B, C, D, t2, sign, w2=1.0, a2=0.0):
    """Crank A at origin, ground D along x, coupler B, rocker C. Frames at first pivots."""
    ax, ay = A * math.cos(t2), A * math.sin(t2)
    ex, ey = D - ax, -ay
    e = math.hypot(ex, ey)
    ca = (B * B + e * e - C * C) / (2 * B * e)
    if abs(ca) > 1:
        return None
    t3 = math.atan2(ey, ex) + sign * math.acos(max(-1.0, min(1.0, ca)))
    bx, by = ax + B * math.cos(t3), ay + B * math.sin(t3)
    t4 = math.atan2(by, bx - D)
    E2, E3, E4 = cmath.exp(1j * t2), cmath.exp(1j * t3), cmath.exp(1j * t4)
    # i A w2 E2 + i B w3 E3 = i C w4 E4
    M = np.array([[(1j * B * E3).real, (-1j * C * E4).real], [(1j * B * E3).imag, (-1j * C * E4).imag]])
    rhs = -1j * A * w2 * E2
    w3, w4 = np.linalg.solve(M, [rhs.real, rhs.imag])
    # A(i a2 − w2²)E2 + B(i a3 − w3²)E3 = C(i a4 − w4²)E4
    rhs = -(A * (1j * a2 - w2 ** 2) * E2) + B * w3 ** 2 * E3 - C * w4 ** 2 * E4
    a3, a4 = np.linalg.solve(M, [rhs.real, rhs.imag])
    q = [0.0, 0.0, t2, ax, ay, t3, D, 0.0, t4]
    v_tip = 1j * A * w2 * E2
    a_tip = A * (1j * a2 - w2 ** 2) * E2
    qd = [0.0, 0.0, w2, *c2(v_tip), w3, 0.0, 0.0, w4]
    qdd = [0.0, 0.0, a2, *c2(a_tip), a3, 0.0, 0.0, a4]
    return q, qd, qdd


def four_bar_model(A, B, C, D, start):
    return {
        "ground": {"id": "ground", "pose": {"x": 0.0, "y": 0.0, "theta": 0.0}},
        "bodies": [body("crank", start[0:3]), body("coupler", start[3:6]), body("rocker", start[6:9])],
        "joints": [
            rev("j-ground-crank", "ground", "crank", [0, 0], [0, 0]),
            rev("j-crank-coupler", "crank", "coupler", [A, 0], [0, 0]),
            rev("j-coupler-rocker", "coupler", "rocker", [B, 0], [C, 0]),
            rev("j-rocker-ground", "rocker", "ground", [0, 0], [D, 0]),
        ],
        "drivers": [{"id": "d-crank", "jointId": "j-ground-crank", "coordinate": "angle"}],
    }


def change_point_four_bar():
    # Grashof equality s + l = p + q: 0.04 + 0.10 = 0.08 + 0.06. At crank angle 0 the links
    # fold collinear (|A − O4| = 0.02 = coupler − rocker): the two assembly branches meet.
    A, B, C, D = 0.04, 0.10, 0.08, 0.06
    t0, t1, n = 0.5, 0.5 + 2 * math.pi, 145
    inputs = [t0 + (t1 - t0) * k / (n - 1) for k in range(n)]
    singular = 2 * math.pi
    expected = []
    for u in inputs:
        if u < singular - 1e-12:
            q, qd, qdd = four_bar(A, B, C, D, u, -1)
            expected.append({"code": 0, "q": q, "qd": qd, "qdd": qdd})
        else:
            expected.append({"code": 2, "q": None, "qd": None, "qdd": None})
    # Samples within this distance (rad) of the singular input are not compared: near the
    # change point the sampler may stop slightly early (that is its job).
    q0, _, _ = four_bar(A, B, C, D, inputs[0], -1)
    # At crank angle 0 everything lies flat on the x axis: crank tip (A, 0), coupler pointing +x.
    sing_q = [0.0, 0.0, 0.0, A, 0.0, 0.0, D, 0.0, 0.0]
    write("four-bar-change-point", {
        "name": "four-bar-change-point",
        "description": "Change-point four-bar (s + l = p + q). Driving the crank through a full turn reaches the "
                       "singular folded pose at crank angle 2π, where the two branches meet. The sampler must stop "
                       "there with branchEvent 'stopped-at-singularity' and mark the rest invalid; it must not "
                       "continue on either branch.",
        "source": "closed form (circle intersection) and vector-loop velocity/acceleration",
        "units": UNITS, "qLayout": LAYOUT, "tolerances": TIGHT,
        "model": four_bar_model(A, B, C, D, rough(q0)),
        "cases": [case("full-turn", rough(q0), inputs, [1.0] * n, [0.0] * n, expected,
                       expect_stop={"branchEvent": "stopped-at-singularity", "input": singular, "window": 0.25})],
        "checks": {"singularPose": sing_q, "singularInput": 0.0},
    })


# ---------------------------------------------------------------- slider-crank

def slider_crank(r, l, e, t2, w2=1.0, a2=0.0):
    s2, c2_ = math.sin(t2), math.cos(t2)
    t3 = math.asin((e - r * s2) / l)
    x = r * c2_ + l * math.cos(t3)
    w3 = -r * c2_ * w2 / (l * math.cos(t3))
    xd = -r * s2 * w2 - l * math.sin(t3) * w3
    a3 = (r * s2 * w2 ** 2 - r * c2_ * a2 + l * math.sin(t3) * w3 ** 2) / (l * math.cos(t3))
    xdd = -r * c2_ * w2 ** 2 - r * s2 * a2 - l * math.cos(t3) * w3 ** 2 - l * math.sin(t3) * a3
    q = [0.0, 0.0, t2, r * c2_, r * s2, t3, x, e, 0.0]
    qd = [0.0, 0.0, w2, -r * s2 * w2, r * c2_ * w2, w3, xd, 0.0, 0.0]
    qdd = [0.0, 0.0, a2, -r * c2_ * w2 ** 2 - r * s2 * a2, -r * s2 * w2 ** 2 + r * c2_ * a2, a3, xdd, 0.0, 0.0]
    return q, qd, qdd


def slider_crank_fixture(name, r, l, e, limits):
    n = 73
    inputs = [2 * math.pi * k / (n - 1) for k in range(n)]
    expected = []
    for u in inputs:
        q, qd, qdd = slider_crank(r, l, e, u)
        lo, hi = limits.get("min", -1e9), limits.get("max", 1e9)
        code = 0 if lo - 1e-12 <= q[6] <= hi + 1e-12 else 1
        expected.append({"code": code, "q": q, "qd": qd, "qdd": qdd})
    q0 = expected[0]["q"]
    start = rough(q0)
    start[7] = e  # the slider starts on its guide (a sketch would snap it)
    model = {
        "ground": {"id": "ground", "pose": {"x": 0.0, "y": 0.0, "theta": 0.0}},
        "bodies": [body("crank", start[0:3]), body("rod", start[3:6]), body("slider", start[6:9])],
        "joints": [
            rev("j-ground-crank", "ground", "crank", [0, 0], [0, 0]),
            rev("j-crank-rod", "crank", "rod", [r, 0], [0, 0]),
            rev("j-rod-slider", "rod", "slider", [l, 0], [0, 0]),
            {"kind": "prismatic", "id": "j-slider-guide", "bodyA": "ground", "bodyB": "slider",
             "pointA": [0.0, e], "pointB": [0.0, 0.0], "axisAngle": 0.0, "relativeAngle": 0.0, "limits": limits},
        ],
        "drivers": [{"id": "d-crank", "jointId": "j-ground-crank", "coordinate": "angle"}],
    }
    stroke = [min(x["q"][6] for x in expected), max(x["q"][6] for x in expected)]
    write(name, {
        "name": name,
        "description": f"Slider-crank, crank {r} m, rod {l} m, offset {e} m, driven by the crank through a full "
                       f"turn. The slider guide has limits {limits}: samples outside are code 1 (solved, invalid).",
        "source": "closed form x = r cos θ + l cos φ, sin φ = (e − r sin θ)/l; velocity and acceleration by "
                  "differentiating the loop equations",
        "units": UNITS, "qLayout": LAYOUT, "tolerances": TIGHT,
        "model": model,
        "cases": [case("full-turn", start, inputs, [1.0] * n, [0.0] * n, expected)],
        "checks": {"stroke": stroke},
    })


# ---------------------------------------------------------------- gears

def gear_fixture(name, mesh, ra, rb):
    sign = 1.0 if mesh == "external" else -1.0
    cx = ra + rb if mesh == "external" else rb - ra
    ta0, tb0 = 0.2, -0.4
    ratio = -sign * ra / rb  # dθB/dθA
    n = 37
    inputs = [ta0 + 2 * math.pi * k / (n - 1) for k in range(n)]
    expected = []
    for u in inputs:
        tb = tb0 + ratio * (u - ta0)
        expected.append({"code": 0, "q": [0.0, 0.0, u, cx, 0.0, tb], "qd": [0.0, 0.0, 1.0, 0.0, 0.0, ratio],
                         "qdd": [0.0] * 6})
    start = [0.0, 0.0, ta0 + 0.05, cx, 0.0, tb0 - 0.08]
    model = {
        "ground": {"id": "ground", "pose": {"x": 0.0, "y": 0.0, "theta": 0.0}},
        "bodies": [body("gear-a", start[0:3]), body("gear-b", start[3:6])],
        "joints": [
            rev("j-axle-a", "ground", "gear-a", [0, 0], [0, 0]),
            rev("j-axle-b", "ground", "gear-b", [cx, 0], [0, 0]),
            {"kind": "gear", "id": "j-mesh", "bodyA": "gear-a", "bodyB": "gear-b", "radiusA": ra, "radiusB": rb,
             "mesh": mesh, "thetaA0": ta0, "thetaB0": tb0},
        ],
        "drivers": [{"id": "d-a", "jointId": "j-axle-a", "coordinate": "angle"}],
    }
    write(name, {
        "name": name,
        "description": f"{mesh.capitalize()} gear pair, radii {ra} and {rb} m. Gear B turns by "
                       f"{ratio:+.4f} × gear A ({'opposite' if sign > 0 else 'same'} direction).",
        "source": "gear relation r_A Δθ_A ± r_B Δθ_B = 0",
        "units": UNITS, "qLayout": LAYOUT, "tolerances": TIGHT,
        "model": model,
        "cases": [case("one-turn-of-a", start, inputs, [1.0] * n, [0.0] * n, expected)],
        "checks": {"ratio": ratio},
    })


# ---------------------------------------------------------------- quick-return (crank-shaper)

def quick_return():
    d, r = 0.10, 0.04          # rocker pivot O4 at origin, crank pivot O2 at (0, d), crank radius r
    s0, s1 = 0.05, 0.13        # slot on the rocker, from its pivot (slot ends are the limits)
    n = 73
    inputs = [2 * math.pi * k / (n - 1) for k in range(n)]
    expected = []
    for t2 in inputs:
        ax, ay = r * math.cos(t2), d + r * math.sin(t2)
        axd, ayd = -r * math.sin(t2), r * math.cos(t2)
        axdd, aydd = -r * math.cos(t2), -r * math.sin(t2)
        rho2 = ax * ax + ay * ay
        t4 = math.atan2(ay, ax)
        num = ax * ayd - ay * axd
        w4 = num / rho2
        numd = ax * aydd - ay * axdd
        a4 = (numd * rho2 - num * 2 * (ax * axd + ay * ayd)) / rho2 ** 2
        disp = math.sqrt(rho2) - s0
        code = 0 if -1e-12 <= disp <= (s1 - s0) + 1e-12 else 1
        expected.append({"code": code, "q": [0.0, d, t2, 0.0, 0.0, t4], "qd": [0.0, 0.0, 1.0, 0.0, 0.0, w4],
                         "qdd": [0.0, 0.0, 0.0, 0.0, 0.0, a4]})
    q0 = expected[0]["q"]
    start = [q0[0], q0[1], q0[2] + 0.04, 0.0, 0.0, q0[5] - 0.05]
    model = {
        "ground": {"id": "ground", "pose": {"x": 0.0, "y": 0.0, "theta": 0.0}},
        "bodies": [body("crank", start[0:3]), body("rocker", start[3:6])],
        "joints": [
            rev("j-ground-crank", "ground", "crank", [0, d], [0, 0]),
            rev("j-ground-rocker", "ground", "rocker", [0, 0], [0, 0]),
            {"kind": "pinInSlot", "id": "j-pin-slot", "bodyA": "rocker", "bodyB": "crank",
             "slotStart": [s0, 0.0], "slotEnd": [s1, 0.0], "pin": [r, 0.0]},
        ],
        "drivers": [{"id": "d-crank", "jointId": "j-ground-crank", "coordinate": "angle"}],
    }
    limit_samples = [k for k, x in enumerate(expected) if x["code"] == 1]
    stop_expected = []
    first = limit_samples[0]
    for k, x in enumerate(expected):
        stop_expected.append(x if k <= first else {"code": 2, "q": None, "qd": None, "qdd": None})
    write("quick-return", {
        "name": "quick-return",
        "description": "Crank-shaper quick-return: crank pin slides in a slot on the rocker. The slot ends "
                       f"({s0}–{s1} m from the rocker pivot) are range limits: near the top of the crank circle the "
                       "pin runs past the slot end, so those samples are solved but invalid (code 1). With "
                       "stopOnLimit the study stops at the first one.",
        "source": "closed form θ4 = atan2(d + r sin θ2, r cos θ2) and its derivatives",
        "units": UNITS, "qLayout": LAYOUT, "tolerances": TIGHT,
        "model": model,
        "cases": [
            case("full-turn-continue", start, inputs, [1.0] * n, [0.0] * n, expected),
            case("full-turn-stop", start, inputs, [1.0] * n, [0.0] * n, stop_expected, stop_on_limit=True),
        ],
        "checks": {"limitSamples": limit_samples},
    })


# ---------------------------------------------------------------- parallel cranks (redundant)

def parallel_cranks():
    r, L = 0.03, 0.06
    n = 29
    lo, hi = math.radians(20), math.radians(160)
    inputs = [lo + (hi - lo) * k / (n - 1) for k in range(n)]
    expected = []
    for t in inputs:
        c, s = math.cos(t), math.sin(t)
        q = [0, 0, t, L, 0, t, 2 * L, 0, t, r * c, r * s, 0.0]
        qd = [0, 0, 1, 0, 0, 1, 0, 0, 1, -r * s, r * c, 0.0]
        qdd = [0, 0, 0, 0, 0, 0, 0, 0, 0, -r * c, -r * s, 0.0]
        expected.append({"code": 0, "q": q, "qd": qd, "qdd": qdd})
    start = rough(expected[0]["q"], 0.5)
    model = {
        "ground": {"id": "ground", "pose": {"x": 0.0, "y": 0.0, "theta": 0.0}},
        "bodies": [body("crank-1", start[0:3]), body("crank-2", start[3:6]), body("crank-3", start[6:9]),
                   body("coupler", start[9:12])],
        "joints": [
            rev("j-g1", "ground", "crank-1", [0, 0], [0, 0]),
            rev("j-g2", "ground", "crank-2", [L, 0], [0, 0]),
            rev("j-g3", "ground", "crank-3", [2 * L, 0], [0, 0]),
            rev("j-1c", "crank-1", "coupler", [r, 0], [0, 0]),
            rev("j-2c", "crank-2", "coupler", [r, 0], [L, 0]),
            rev("j-3c", "crank-3", "coupler", [r, 0], [2 * L, 0]),
        ],
        "drivers": [{"id": "d-1", "jointId": "j-g1", "coordinate": "angle"}],
    }
    write("parallel-cranks-redundant", {
        "name": "parallel-cranks-redundant",
        "description": "Three equal parallel cranks joined by one coupler (a locomotive coupling rod). Grübler "
                       "counts 0 degrees of freedom, but the third crank only repeats what the first two impose: "
                       "one redundant equation, mobility 1. The solver must solve it, report the redundancy, and "
                       "report conflict if a crank length is changed (checks.inconsistent).",
        "source": "closed form: every crank at the input angle, coupler translating",
        "units": UNITS, "qLayout": LAYOUT, "tolerances": TIGHT,
        "model": model,
        "cases": [case("20-to-160-deg", start, inputs, [1.0] * n, [0.0] * n, expected)],
        "checks": {"structuralDof": 0, "numericalMobility": 1, "redundantEquations": 1,
                   "inconsistent": {"joint": "j-3c", "pointA": [r * 1.05, 0]}},
    })


# ---------------------------------------------------------------- compound gripper (multi-loop)

GR = dict(a=0.03, c=0.01, l=0.035, j1=0.02, j2=0.06, f=0.016, k=0.058, pk=(0.0, -0.015))


def gripper_loops(phis, y, side):
    """Loop residuals for one side. phis = (φL, φJ, φF, φK); side +1 right, −1 left (mirror)."""
    g = GR
    pL, pJ, pF, pK = phis
    e = lambda t: np.exp(1j * t)
    S = side * g["c"] + 1j * y
    PJ = side * g["a"] + 0j
    PK = PJ + side * g["pk"][0] + 1j * g["pk"][1]
    r1 = S + g["l"] * e(pL) - (PJ + g["j1"] * e(pJ))
    tip = PJ + g["j2"] * e(pJ)
    r2 = tip + g["f"] * e(pF) - (PK + g["k"] * e(pK))
    return np.array([r1.real, r1.imag, r2.real, r2.imag]), np.array([r1, r2])


def gripper_solve(y, side, guess):
    f = lambda p: gripper_loops(p, y, side)[0]
    sol, info, ier, msg = fsolve(f, guess, xtol=1e-15, full_output=True)
    assert np.max(np.abs(f(sol))) < 1e-15, msg
    return sol


def gripper_rates(phis, y, side):
    """dφ/dy by implicit differentiation with complex-step partial derivatives (exact)."""
    h = 1e-30
    J = np.zeros((4, 4))
    for k in range(4):
        p = np.array(phis, dtype=complex)
        p[k] += 1j * h
        J[:, k] = np.imag(gripper_loops_c(p, y, side)) / h
    Fy = np.imag(gripper_loops_c(np.array(phis, dtype=complex), y + 1j * h, side)) / h
    return np.linalg.solve(J, -Fy)


def gripper_accels(phis, d1, y, side):
    """d²φ/dy² exactly: differentiate F(φ(y), y) = 0 twice. Each loop term l·e^{iφ} has second
    directional derivative −l φ'² e^{iφ}; the actuator term is linear in y."""
    g = GR
    pL, pJ, pF, pK = phis
    dL, dJ, dF, dK = d1
    e = lambda t: complex(math.cos(t), math.sin(t))
    s1 = -g["l"] * dL ** 2 * e(pL) + g["j1"] * dJ ** 2 * e(pJ)
    s2 = -g["j2"] * dJ ** 2 * e(pJ) - g["f"] * dF ** 2 * e(pF) + g["k"] * dK ** 2 * e(pK)
    h = 1e-30
    J = np.zeros((4, 4))
    for k in range(4):
        p = np.array(phis, dtype=complex)
        p[k] += 1j * h
        J[:, k] = np.imag(gripper_loops_c(p, y, side)) / h
    return np.linalg.solve(J, -np.array([s1.real, s1.imag, s2.real, s2.imag]))


def gripper_loops_c(p, y, side):
    """Complex-step-safe version of the loop residuals (real/imag split done by components)."""
    g = GR
    pL, pJ, pF, pK = p
    cs = lambda t: (np.cos(t), np.sin(t))
    cL, sL = cs(pL)
    cJ, sJ = cs(pJ)
    cF, sF = cs(pF)
    cK, sK = cs(pK)
    ax = side * g["a"]
    kx, ky = ax + side * g["pk"][0], g["pk"][1]
    r1x = side * g["c"] + g["l"] * cL - (ax + g["j1"] * cJ)
    r1y = y + g["l"] * sL - (g["j1"] * sJ)
    r2x = ax + g["j2"] * cJ + g["f"] * cF - (kx + g["k"] * cK)
    r2y = g["j2"] * sJ + g["f"] * sF - (ky + g["k"] * sK)
    return np.array([r1x, r1y, r2x, r2y])


def gripper_side_bodies(phis, y, side, d1, d2):
    """Body coordinates (L, J, F, K) and their y-derivatives from link angles."""
    g = GR
    pL, pJ, pF, pK = phis
    ax = side * g["a"]
    kx, ky = ax + side * g["pk"][0], g["pk"][1]
    q = [side * g["c"], y, pL,
         ax, 0.0, pJ,
         ax + g["j2"] * math.cos(pJ), g["j2"] * math.sin(pJ), pF,
         kx, ky, pK]
    dL, dJ, dF, dK = d1
    qd = [0.0, 1.0, dL, 0.0, 0.0, dJ, -g["j2"] * math.sin(pJ) * dJ, g["j2"] * math.cos(pJ) * dJ, dF, 0.0, 0.0, dK]
    aL, aJ, aF, aK = d2
    qdd = [0.0, 0.0, aL, 0.0, 0.0, aJ,
           -g["j2"] * (math.cos(pJ) * dJ ** 2 + math.sin(pJ) * aJ),
           g["j2"] * (-math.sin(pJ) * dJ ** 2 + math.cos(pJ) * aJ), aF, 0.0, 0.0, aK]
    return q, qd, qdd


def compound_gripper():
    g = GR
    n = 41
    y0, y1 = 0.0, 0.012
    inputs = [y0 + (y1 - y0) * k / (n - 1) for k in range(n)]
    guess = {1: np.array([0.507, 1.01, -1.63, 1.01]), -1: np.array([math.pi - 0.507, math.pi - 1.01, math.pi + 1.63, math.pi - 1.01])}
    sols = {1: [], -1: []}
    for side in (1, -1):
        p = guess[side]
        for y in inputs:
            p = gripper_solve(y, side, p)
            sols[side].append(p.copy())
    expected = []
    h = 1e-5
    for i, y in enumerate(inputs):
        q = [0.0, y, 0.0]
        qd = [0.0, 1.0, 0.0]
        qdd = [0.0, 0.0, 0.0]
        for side in (1, -1):
            p = sols[side][i]
            d1 = gripper_rates(p, y, side)
            d2 = gripper_accels(p, d1, y, side)
            # Cross-check against a 5-point difference of the rates.
            vals = []
            for m in (-2, -1, 1, 2):
                pm = gripper_solve(y + m * h, side, p + d1 * m * h)
                vals.append(gripper_rates(pm, y + m * h, side))
            fd = (vals[0] - 8 * vals[1] + 8 * vals[2] - vals[3]) / (12 * h)
            assert np.max(np.abs(fd - d2)) <= 1e-6 * (1 + np.max(np.abs(d2))), (fd, d2)
            bq, bqd, bqdd = gripper_side_bodies(p, y, side, d1, d2)
            q += bq
            qd += bqd
            qdd += bqdd
        expected.append({"code": 0, "q": q, "qd": qd, "qdd": qdd})
    start = rough(expected[0]["q"], 0.6)
    start[0], start[2] = 0.0, 0.0
    names = ["actuator"] + [f"{p}-{s}" for s in ("right", "left") for p in ("link", "jaw", "finger", "rocker")]
    bodies = [body(nm, start[3 * i:3 * i + 3]) for i, nm in enumerate(names)]
    joints = [{"kind": "prismatic", "id": "j-actuator", "bodyA": "ground", "bodyB": "actuator", "pointA": [0, 0],
               "pointB": [0, 0], "axisAngle": math.pi / 2, "relativeAngle": 0.0}]
    for side, s in ((1, "right"), (-1, "left")):
        ax = side * g["a"]
        joints += [
            rev(f"j-act-link-{s}", "actuator", f"link-{s}", [side * g["c"], 0], [0, 0]),
            rev(f"j-link-jaw-{s}", f"link-{s}", f"jaw-{s}", [g["l"], 0], [g["j1"], 0]),
            rev(f"j-ground-jaw-{s}", "ground", f"jaw-{s}", [ax, 0], [0, 0]),
            rev(f"j-jaw-finger-{s}", f"jaw-{s}", f"finger-{s}", [g["j2"], 0], [0, 0]),
            rev(f"j-finger-rocker-{s}", f"finger-{s}", f"rocker-{s}", [g["f"], 0], [g["k"], 0]),
            rev(f"j-ground-rocker-{s}", "ground", f"rocker-{s}", [ax + side * g["pk"][0], g["pk"][1]], [0, 0]),
        ]
    model = {
        "ground": {"id": "ground", "pose": {"x": 0.0, "y": 0.0, "theta": 0.0}},
        "bodies": bodies,
        "joints": joints,
        "drivers": [{"id": "d-actuator", "jointId": "j-actuator", "coordinate": "displacement"}],
    }
    tol = TIGHT
    write("compound-gripper", {
        "name": "compound-gripper",
        "description": "Two-jaw gripper: an actuator slides on a vertical guide and drives two mirrored jaws "
                       "through links; each jaw carries a finger held by a rocker (a second loop per side). Nine "
                       "bodies, four loops, one input.",
        "source": "link-angle loop-closure equations solved with scipy (1e-15); velocities and accelerations "
                  "by differentiating the loop equations once and twice (complex-step partials, exact second "
                  "derivatives of the l·e^{iφ} terms), cross-checked against a 5-point difference",
        "units": UNITS, "qLayout": LAYOUT, "tolerances": tol,
        "model": model,
        "cases": [case("open-to-close", start, inputs, [1.0] * n, [0.0] * n, expected)],
        "checks": {"structuralDof": 1},
    })


# ---------------------------------------------------------------- free body sweep with clearance

def seg_dist(p, a, b):
    ab = (b[0] - a[0], b[1] - a[1])
    t = ((p[0] - a[0]) * ab[0] + (p[1] - a[1]) * ab[1]) / (ab[0] ** 2 + ab[1] ** 2)
    t = max(0.0, min(1.0, t))
    c = (a[0] + t * ab[0], a[1] + t * ab[1])
    return math.hypot(p[0] - c[0], p[1] - c[1])


def free_body_sweep():
    rho = 0.01
    p0, ang = (-0.06, 0.03), 0.0
    wall = ([-0.01, 0.0], [0.02, 0.012])
    n = 121
    travel = 0.12
    inputs = [travel * k / (n - 1) for k in range(n)]
    expected, clear = [], []
    for u in inputs:
        x, y = p0[0] + u * math.cos(ang), p0[1] + u * math.sin(ang)
        expected.append({"code": 0, "q": [x, y, 0.0], "qd": [math.cos(ang), math.sin(ang), 0.0], "qdd": [0.0] * 3})
        clear.append(seg_dist((x, y), wall[0], wall[1]) - rho)
    # Continuous minimum: the puck centre passes the wall's upper end (0.02, 0.012) at height 0.03.
    cont_min = min(seg_dist((p0[0] + t * 1e-5, p0[1]), wall[0], wall[1]) for t in range(12001)) - rho
    start = [p0[0] + 0.001, p0[1] - 0.0008, 0.03]
    model = {
        "ground": {"id": "ground", "pose": {"x": 0.0, "y": 0.0, "theta": 0.0},
                   "geometry": [{"kind": "segment", "a": wall[0], "b": wall[1]}]},
        "bodies": [{"id": "puck", "pose": {"x": start[0], "y": start[1], "theta": start[2]},
                    "geometry": [{"kind": "circle", "center": [0.0, 0.0], "radius": rho}]}],
        "joints": [{"kind": "prismatic", "id": "j-sweep", "bodyA": "ground", "bodyB": "puck", "pointA": list(p0),
                    "pointB": [0.0, 0.0], "axisAngle": ang, "relativeAngle": 0.0}],
        "drivers": [{"id": "d-sweep", "jointId": "j-sweep", "coordinate": "displacement"}],
    }
    write("free-body-sweep-clearance", {
        "name": "free-body-sweep-clearance",
        "description": "A 10 mm puck swept 120 mm along x past a slanted wall (a sweep is an ordinary prismatic "
                       "joint plus driver). Clearance at each sample and its minimum against the analytic "
                       "point-to-segment distance minus the radius.",
        "source": "analytic point-to-segment distance",
        "units": UNITS, "qLayout": LAYOUT, "tolerances": TIGHT,
        "model": model,
        "cases": [case("sweep", start, inputs, [1.0] * n, [0.0] * n, expected)],
        "checks": {"clearance": {"bodyA": "puck", "bodyB": "ground", "values": clear, "min": min(clear),
                                 "minIndex": clear.index(min(clear)), "continuousMin": cont_min}},
    })


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    slider_crank_fixture("slider-crank", 0.03, 0.10, 0.0, {"min": 0.072, "max": 0.13})
    slider_crank_fixture("slider-crank-offset", 0.03, 0.10, 0.015, {"min": 0.06, "max": 0.12})
    gear_fixture("gear-pair-external", "external", 0.02, 0.05)
    gear_fixture("gear-pair-internal", "internal", 0.02, 0.06)
    quick_return()
    compound_gripper()
    change_point_four_bar()
    parallel_cranks()
    free_body_sweep()


if __name__ == "__main__":
    main()
