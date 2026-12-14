#!/usr/bin/env python3
"""Generate fixtures/mechanisms/four-bar-crank-rocker.json from the closed-form solution.

Run: python3 scripts/gen_fourbar_fixture.py
The fixture is committed; this script documents exactly how its expected values were made.
Body frames: each link's frame sits at its first pivot with +x along the link.
"""
import json
import math
import pathlib

from gen_mechanism_fixtures import case, four_bar
from gen_mechanism_fixtures import rough as sketch_start

A, B, C, D = 0.04, 0.12, 0.08, 0.10  # crank, coupler, rocker, ground (m) — Grashof crank-rocker


def wrap(t):
    return math.atan2(math.sin(t), math.cos(t))


def closed_form(theta2, sign):
    ax, ay = A * math.cos(theta2), A * math.sin(theta2)
    ex, ey = D - ax, -ay
    e = math.hypot(ex, ey)
    cos_alpha = (B * B + e * e - C * C) / (2 * B * e)
    if abs(cos_alpha) > 1:
        return None
    phi = math.atan2(ey, ex)
    theta3 = phi + sign * math.acos(cos_alpha)
    bx, by = ax + B * math.cos(theta3), ay + B * math.sin(theta3)
    theta4 = math.atan2(by, bx - D)
    return [0.0, 0.0, wrap(theta2), ax, ay, wrap(theta3), D, 0.0, wrap(theta4)]


def main():
    root = pathlib.Path(__file__).resolve().parent.parent
    start = closed_form(math.radians(60), +1)
    # Authored pose: the closed-form pose perturbed as a rough sketch would be (~2 mm, ~3°).
    rough = [start[0], start[1], start[2] + 0.05, start[3] + 0.002, start[4] - 0.0015, start[5] + 0.04,
             start[6], start[7], start[8] - 0.05]
    model = {
        "ground": {"id": "ground", "pose": {"x": 0.0, "y": 0.0, "theta": 0.0}},
        "bodies": [
            {"id": "crank", "pose": {"x": rough[0], "y": rough[1], "theta": rough[2]}},
            {"id": "coupler", "pose": {"x": rough[3], "y": rough[4], "theta": rough[5]}},
            {"id": "rocker", "pose": {"x": rough[6], "y": rough[7], "theta": rough[8]}},
        ],
        "joints": [
            {"kind": "revolute", "id": "j-ground-crank", "bodyA": "ground", "bodyB": "crank",
             "pointA": [0.0, 0.0], "pointB": [0.0, 0.0]},
            {"kind": "revolute", "id": "j-crank-coupler", "bodyA": "crank", "bodyB": "coupler",
             "pointA": [A, 0.0], "pointB": [0.0, 0.0]},
            {"kind": "revolute", "id": "j-coupler-rocker", "bodyA": "coupler", "bodyB": "rocker",
             "pointA": [B, 0.0], "pointB": [C, 0.0]},
            {"kind": "revolute", "id": "j-rocker-ground", "bodyA": "rocker", "bodyB": "ground",
             "pointA": [0.0, 0.0], "pointB": [D, 0.0]},
        ],
        "drivers": [{"id": "d-crank", "jointId": "j-ground-crank", "coordinate": "angle"}],
    }
    branches = []
    for name, sign in (("plus", +1), ("minus", -1)):
        samples = []
        for k in range(24):
            t = 2 * math.pi * k / 24
            q = closed_form(t, sign)
            samples.append({"input": t, "q": q})
        branches.append({"name": name, "sign": sign, "samples": samples})

    # M3: sampling cases over a full turn (5° steps) with velocities and accelerations from the
    # vector-loop equations, for unit crank rate. Each branch starts from a rough sketch of itself.
    cases = []
    n = 73
    for name, sign in (("plus", +1), ("minus", -1)):
        inputs = [2 * math.pi * k / (n - 1) for k in range(n)]
        expected = []
        for t in inputs:
            q, qd, qdd = four_bar(A, B, C, D, t, sign)
            expected.append({"code": 0, "q": q, "qd": qd, "qdd": qdd})
        cases.append(case(f"full-turn-{name}", sketch_start(expected[0]["q"]), inputs, [1.0] * n, [0.0] * n, expected))
    fixture = {
        "name": "four-bar-crank-rocker",
        "description": "Grashof crank-rocker four-bar. Expected poses from the closed form "
                       "(circle intersection) for both assembly branches, crank angle 0..345 deg in 15 deg steps.",
        "units": "SI: metres, radians, CCW positive, world frame x right / y up",
        "dimensions": {"crank": A, "coupler": B, "rocker": C, "ground": D},
        "qLayout": "per moving body in model order: x, y, theta",
        "tolerances": {"position": 1e-9, "angle": 1e-9, "velocity": 1e-8, "acceleration": 1e-7},
        "model": model,
        "branches": branches,
        "cases": cases,
    }
    out = root / "fixtures" / "mechanisms" / "four-bar-crank-rocker.json"
    out.write_text(json.dumps(fixture, indent=2) + "\n")
    print(f"wrote {out}")


if __name__ == "__main__":
    main()
