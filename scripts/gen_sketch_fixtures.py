#!/usr/bin/env python3
"""Generate the recognition fixtures (ADR-015) in fixtures/sketches/.

Run: python3 scripts/gen_sketch_fixtures.py   (standard library only; seeded, so the output is stable)

Each fixture is a hand-drawn-looking mechanism: pen strokes sampled about every millimetre with
a smooth wobble, ends that stop short or run past, pressure and timestamps, as the app records
them. With it, what a person drawing it meant:

  expect.parts   stroke-id sets that are one part each (existing parts are listed too, flagged)
  expect.joints  {kind: "revolute" | "fixed", at: [x, y] (m), strokes: [a, b]} where a and b are
                 one stroke of each part; "ground" stands for the ground
  expect.shapes  {stroke, kind: "line" | "circle" | "arc"} for strokes clearly meant as that shape
  expect.ground  loose strokes meant as ground (lines, hatching, pivot marks): never parts
  expect.drives  {kind: "gear" | "belt" | "crossed", wheels: [a, b]} for circles meant to mesh or
                 to be joined by a belt (the belt's lines are listed under ground: they stay ink)

Some fixtures are deliberately hard (gaps, overshoot, an L bracket drawn as two strokes, a slider
the recogniser does not handle). The score against them is the recorded baseline, not a target
of 100%.
"""
import json
import math
import pathlib
import random

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "fixtures" / "sketches"
CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
WIDTH = 0.0006  # pen width (m)
MM = 0.001


class Sketch:
    def __init__(self, name: str, seed: int, description: str):
        self.name = name
        self.description = description
        self.rng = random.Random(seed)
        self.n = 0
        self.t = 0.0
        self.ground = self.id()
        self.strokes: list[dict] = []
        self.bodies: list[dict] = []
        self.parts: list[dict] = []
        self.joints: list[dict] = []
        self.shapes: list[dict] = []
        self.ground_strokes: list[str] = []
        self.drives: list[dict] = []

    def id(self) -> str:
        self.n += 1
        k, s = self.n, ""
        for _ in range(17):
            s = CROCKFORD[k % 32] + s
            k //= 32
        return "01JSKETCH" + s

    # -- pen ---------------------------------------------------------------------------------
    def pen(self, pts: list[tuple[float, float]], wobble: float = 0.35, owner: str | None = None) -> str:
        """A stroke through `pts` (mm), sampled ~1 mm apart, with a smooth sideways wobble."""
        rng = self.rng
        phases = [rng.uniform(0, 2 * math.pi) for _ in range(3)]
        dense: list[tuple[float, float]] = []
        for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
            n = max(2, int(math.hypot(x1 - x0, y1 - y0)))
            dense += [(x0 + (x1 - x0) * k / n, y0 + (y1 - y0) * k / n) for k in range(n)]
        dense.append(pts[-1])
        total = sum(math.hypot(b[0] - a[0], b[1] - a[1]) for a, b in zip(dense, dense[1:])) or 1
        samples: list[float] = []
        s = 0.0
        for i, (x, y) in enumerate(dense):
            if i:
                s += math.hypot(x - dense[i - 1][0], y - dense[i - 1][1])
            a = dense[max(0, i - 1)]
            b = dense[min(len(dense) - 1, i + 1)]
            dx, dy = b[0] - a[0], b[1] - a[1]
            ln = math.hypot(dx, dy) or 1
            u = s / total
            w = wobble * sum(math.sin(2 * math.pi * f * u + p) for f, p in zip((1.3, 2.9, 6.1), phases)) / 2
            w *= max(0.0, math.sin(math.pi * u)) ** 0.5  # the pen lands and lifts on the line
            self.t += 8
            samples += [
                round((x - dy / ln * w) * MM, 7),
                round((y + dx / ln * w) * MM, 7),
                round(self.t, 1),
                round(0.35 + 0.15 * math.sin(3 * u + phases[0]), 3),
            ]
        sid = self.id()
        st = {
            "id": sid,
            "sampleLayout": "x,y,t,p",
            "samples": samples,
            "style": {"color": "#1f1d1a", "width": WIDTH},
            "pointerType": "pen",
        }
        if owner:
            st["ownerBodyId"] = owner
        self.strokes.append(st)
        self.t += 400
        return sid

    def ends(self, a, b, short=0.6, over=0.8):
        """A link's drawn ends: each stops short of or runs past the intended point."""
        dx, dy = b[0] - a[0], b[1] - a[1]
        ln = math.hypot(dx, dy)
        ux, uy = dx / ln, dy / ln
        e0 = self.rng.uniform(-over, short)
        e1 = self.rng.uniform(-over, short)
        j = lambda: self.rng.uniform(-0.4, 0.4)
        return (a[0] + ux * e0 + j(), a[1] + uy * e0 + j()), (b[0] - ux * e1 + j(), b[1] - uy * e1 + j())

    def link(self, a, b, **kw) -> str:
        p, q = self.ends(a, b, **kw)
        return self.pen([p, q])

    def circle(self, c, r, start=0.0, wobble=0.25, close=1.0) -> str:
        n = max(24, int(2 * math.pi * r))
        sweep = 2 * math.pi * close
        return self.pen(
            [(c[0] + r * math.cos(start + sweep * k / n), c[1] + r * math.sin(start + sweep * k / n)) for k in range(n + 1)],
            wobble,
        )

    def arc(self, c, r, a0, a1) -> str:
        n = max(12, int(abs(a1 - a0) * r))
        return self.pen([(c[0] + r * math.cos(a0 + (a1 - a0) * k / n), c[1] + r * math.sin(a0 + (a1 - a0) * k / n)) for k in range(n + 1)])

    def triangle(self, at) -> str:
        """A pivot mark: a small triangle under a ground pivot."""
        x, y = at
        sid = self.pen([(x, y - 0.8), (x - 3.5, y - 6), (x + 3.5, y - 6), (x, y - 0.8)], wobble=0.15)
        self.ground_strokes.append(sid)
        return sid

    def ground_line(self, a, b, hatch=True) -> str:
        sid = self.pen([a, b], wobble=0.3)
        self.ground_strokes.append(sid)
        if hatch:
            n = int((b[0] - a[0]) // 12)
            for k in range(n):
                x = a[0] + 6 + 12 * k
                self.ground_strokes.append(self.pen([(x, a[1] - 0.8), (x - 4, a[1] - 5)], wobble=0.1))
        return sid

    # -- what was meant ----------------------------------------------------------------------
    def part(self, *strokes: str, existing=False):
        self.parts.append({"strokes": list(strokes), **({"existing": True} if existing else {})})

    def pin(self, at, a: str, b: str, kind="revolute"):
        self.joints.append({"kind": kind, "at": [round(at[0] * MM, 6), round(at[1] * MM, 6)], "strokes": [a, b]})

    def shape(self, stroke: str, kind: str):
        self.shapes.append({"stroke": stroke, "kind": kind})

    def body(self, name: str) -> str:
        bid = self.id()
        self.bodies.append({"id": bid, "name": name, "pose": {"x": 0, "y": 0, "theta": 0}, "referencePoints": []})
        return bid

    def write(self) -> None:
        doc = {
            "schemaVersion": 1,
            "id": self.id(),
            "title": self.name,
            "createdAt": "2026-12-15T12:00:00.000Z",
            "modifiedAt": "2026-12-15T12:00:00.000Z",
            "units": {"length": "mm", "lengthPrecision": 1, "angle": "deg", "anglePrecision": 1},
            "scale": {"status": "declared", "nominalMetresPerCssPx": 0.00026458333333333336},
            "sketch": {"strokes": self.strokes, "primitives": []},
            "model": {
                "groundBodyId": self.ground,
                "bodies": [
                    {"id": self.ground, "name": "Ground", "pose": {"x": 0, "y": 0, "theta": 0}, "referencePoints": []},
                    *self.bodies,
                ],
                "joints": [],
                "drivers": [],
            },
            "measurements": [],
            "studies": [],
            "underlays": [],
        }
        out = {
            "name": self.name,
            "description": self.description,
            "units": "SI: metres; stroke samples x, y (m), t (ms), pressure",
            "expect": {
                "parts": self.parts,
                "joints": self.joints,
                "shapes": self.shapes,
                "ground": self.ground_strokes,
                "drives": self.drives,
            },
            "document": doc,
        }
        OUT.mkdir(parents=True, exist_ok=True)
        (OUT / f"{self.name}.json").write_text(json.dumps(out, indent=1) + "\n")


def four_bar_ground_line():
    k = Sketch("four-bar-ground-line", 1, "Crank, coupler and rocker ending on a hatched ground line.")
    k.ground_line((-15, 0), (125, 0))
    A, B, C, D = (10, 0), (100, 0), (10, 30), (78, 55)
    crank, coupler, rocker = k.link(A, C), k.link(C, D), k.link(D, B)
    for s in (crank, coupler, rocker):
        k.part(s)
    k.pin(A, crank, "ground"), k.pin(C, crank, coupler), k.pin(D, coupler, rocker), k.pin(B, rocker, "ground")
    k.write()


def four_bar_pivot_marks():
    k = Sketch("four-bar-pivot-marks", 2, "Four-bar with no ground line: small triangles mark the two ground pivots.")
    A, B, C, D = (0, 0), (70, -5), (-8, 35), (55, 48)
    crank, coupler, rocker = k.link(A, C), k.link(C, D), k.link(D, B)
    k.triangle(A), k.triangle(B)
    for s in (crank, coupler, rocker):
        k.part(s)
    k.pin(A, crank, "ground"), k.pin(C, crank, coupler), k.pin(D, coupler, rocker), k.pin(B, rocker, "ground")
    k.write()


def slider_crank():
    k = Sketch("slider-crank", 3, "Crank on a pivot circle, rod, and a block (small circle) on a guide line. The slider itself is out of scope for M6.")
    A, C, S = (0, 0), (0, 20), (70, 0)
    pivot = k.circle(A, 3.0)
    k.ground_strokes.append(pivot)
    guide = k.pen([(40, -6), (110, -6)], wobble=0.2)
    k.ground_strokes.append(guide)
    crank, rod = k.link(A, C), k.link(C, S)
    block = k.circle(S, 5.5, start=1.0)
    k.part(crank), k.part(rod), k.part(block)
    k.pin(A, crank, "ground"), k.pin(C, crank, rod), k.pin(S, rod, block)
    k.joints.append({"kind": "prismatic", "at": [S[0] * MM, S[1] * MM], "strokes": [block, "ground"]})
    k.write()


def six_bar_t():
    k = Sketch("six-bar-t-junction", 4, "Four-bar plus a dyad: one link ends on the middle of the coupler (a T), another on a pivot triangle.")
    A, B, C, D = (0, 0), (90, 0), (5, 30), (80, 45)
    M = (C[0] + 0.5 * (D[0] - C[0]), C[1] + 0.5 * (D[1] - C[1]))
    E, F = (60, 85), (120, 70)
    crank, coupler, rocker = k.link(A, C), k.link(C, D), k.link(D, B)
    k.triangle(A), k.triangle(B), k.triangle(F)
    d1, d2 = k.link(M, E), k.link(E, F)
    for s in (crank, coupler, rocker, d1, d2):
        k.part(s)
    k.pin(A, crank, "ground"), k.pin(C, crank, coupler), k.pin(D, coupler, rocker), k.pin(B, rocker, "ground")
    k.pin(M, d1, coupler), k.pin(E, d1, d2), k.pin(F, d2, "ground")
    k.write()


def lazy_tongs():
    k = Sketch("lazy-tongs", 5, "Two scissor pairs: links cross mid-length (X) and meet end to end; the first end on a pivot triangle.")
    P = [(0, 0), (0, 30), (40, 0), (40, 30), (80, 0), (80, 30)]
    s1, s2 = k.link(P[0], P[3]), k.link(P[1], P[2])
    s3, s4 = k.link(P[3], P[4]), k.link(P[2], P[5])
    k.triangle(P[0])
    for s in (s1, s2, s3, s4):
        k.part(s)
    k.pin((20, 15), s1, s2), k.pin((60, 15), s3, s4), k.pin(P[3], s1, s3), k.pin(P[2], s2, s4), k.pin(P[0], s1, "ground")
    k.write()


def gaps_and_overshoot():
    k = Sketch("gaps-and-overshoot", 6, "A four-bar drawn loosely: one joint has a 7 mm gap (not connected), one end runs 2 mm past.")
    k.ground_line((-15, 0), (125, 0))
    A, B, C, D = (10, 0), (100, 0), (12, 35), (80, 50)
    crank = k.pen([A, (C[0] + 1.5, C[1] + 1.4)])  # runs past C
    coupler = k.pen([C, (D[0] - 7, D[1] - 1.5)])  # stops 7 mm short of D
    rocker = k.link(D, B)
    for s in (crank, coupler, rocker):
        k.part(s)
    k.pin(A, crank, "ground"), k.pin(C, crank, coupler), k.pin(B, rocker, "ground")
    k.write()


def l_bracket():
    k = Sketch("l-bracket", 7, "Ambiguous: an L bracket drawn as two strokes (one part), with a lever pinned at its end and a pivot triangle at its corner.")
    O, X, Y = (0, 0), (60, 0), (0, 40)
    s1, s2 = k.link(O, X), k.link(O, Y)
    k.triangle(O)
    lever = k.link(X, (95, 30))
    k.part(s1, s2), k.part(lever)
    k.pin(O, s1, "ground"), k.pin(X, s1, lever)
    k.write()


def shapes():
    k = Sketch("shapes", 8, "Loose strokes clearly meant as a line, a circle and an arc, and a scribble that is none of them.")
    line = k.pen([(0, 0), (60, 10)], wobble=0.3)
    circ = k.circle((100, 20), 15, wobble=0.35)
    arc = k.arc((40, 60), 25, 0.2, 2.0)
    k.pen([(120, 60), (130, 75), (140, 58), (150, 80), (158, 61)], wobble=0.5)
    k.shape(line, "line"), k.shape(circ, "circle"), k.shape(arc, "arc")
    for s in (line, circ, arc):
        k.ground_strokes.append(s)
    k.ground_strokes.append(k.strokes[-1]["id"])
    k.write()


def existing_part():
    k = Sketch("existing-part", 9, "A crank already made into a part, and a loose rod drawn from its tip: only the rod and its pin are new.")
    body = k.body("Part 1")
    A, C, S = (0, 0), (0, 25), (60, 10)
    crank = k.pen([A, C], owner=body)
    k.triangle(A)
    rod = k.link(C, S)
    k.part(crank, existing=True), k.part(rod)
    k.pin(A, crank, "ground"), k.pin(C, crank, rod)
    k.write()


def gears():
    k = Sketch("gears", 10, "Two hand-drawn gears meshing outside, and a ring gear with a small gear meshing inside it.")
    a = k.circle((0, 0), 20, wobble=0.3)
    b = k.circle((32.5, 0), 12.5, start=2.0, wobble=0.3)
    ring = k.circle((0, 70), 30, wobble=0.35)
    pin = k.circle((-12, 70), 18, start=1.0, wobble=0.3)
    k.drives += [{"kind": "gear", "wheels": [a, b]}, {"kind": "gear", "wheels": [ring, pin]}]
    k.write()


def belts():
    k = Sketch("belts", 11, "An open belt and a crossed belt, each drawn as two circles and two straight lines.")
    # Open belt: equal pulleys r 12 at (0,0) and (70,0); runs along y = ±12.
    p1 = k.circle((0, 0), 12, wobble=0.25)
    p2 = k.circle((70, 0), 12, start=1.5, wobble=0.25)
    t1 = k.pen([(0, 12), (70, 12)], wobble=0.25)
    t2 = k.pen([(0, -12), (70, -12)], wobble=0.25)
    # Crossed belt: r 10 at (0,60) and r 15 at (80,60); internal tangents.
    import math as m
    c1, c2, r1, r2 = (0, 60), (80, 60), 10, 15
    d = 80
    a = m.acos((r1 + r2) / d)
    runs = []
    for sgn in (1, -1):
        u = (m.cos(sgn * a), m.sin(sgn * a))
        pa = (c1[0] + r1 * u[0], c1[1] + r1 * u[1])
        pb = (c2[0] - r2 * u[0], c2[1] - r2 * u[1])
        runs.append(k.pen([pa, pb], wobble=0.25))
    q1 = k.circle(c1, r1, wobble=0.25)
    q2 = k.circle(c2, r2, start=0.7, wobble=0.25)
    k.ground_strokes += [t1, t2, *runs]
    k.drives += [{"kind": "belt", "wheels": [p1, p2]}, {"kind": "crossed", "wheels": [q1, q2]}]
    k.write()


for f in (gears, belts, four_bar_ground_line, four_bar_pivot_marks, slider_crank, six_bar_t, lazy_tongs, gaps_and_overshoot, l_bracket, shapes, existing_part):
    f()
print(f"wrote {len(list(OUT.glob('*.json')))} fixtures to {OUT.relative_to(ROOT)}")
