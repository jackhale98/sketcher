#!/usr/bin/env python3
"""Landing-page videos from the in-app recordings (apps/web/e2e/landing-shots.spec.ts).

Run the recorder first, from apps/web:
    LANDING_SHOTS=1 PW_CHROME_PATH=... npx playwright test e2e/landing-shots.spec.ts --project=desktop
then, from the repository root:
    python3 scripts/landing_animations.py [folder ...]
(with folder names, only those recordings are rebuilt)

Each recording folder holds PNG frames. `f012-h250.png` is a drawing step held for 250 ms; frames
without a hold are motion steps, one video frame each at 30 frames a second. `motion.json` says
where the motion starts and whether it loops (a full turn: the last step equals the first and is
dropped) or plays out and back (part of a range, so the video never jumps).

Writes, per recording, an H.264 MP4 (hardware-decoded on phones), a VP9 WebM (for browsers
without H.264) and a still WebP (the first motion frame: the poster, and the picture shown when
reduced motion is asked for).
"""

import json
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FRAMES = ROOT / "apps/web/test-results/landing"
OUT = ROOT / "apps/web/public/about/img"
FPS = 30

# folder -> (output name, crop device px off the bottom, output width, motion repeats)
RECORDINGS = {
    "hero": ("six-bar", 0, 810, 2),
    "quick": ("quick-return", 30, 600, 1),
    "watt": ("watt", 30, 600, 1),
    "yoke": ("scotch-yoke", 30, 600, 1),
    "trammel": ("trammel", 30, 600, 1),
    "tongs": ("lazy-tongs", 30, 600, 1),
    "panto": ("pantograph", 30, 600, 1),
    "cam": ("heart-cam", 30, 600, 1),
    "gears": ("gears-belt", 30, 600, 1),
    "tackle": ("tackle", 30, 600, 1),
    "rack": ("rack-pinion", 30, 600, 1),
}


def sequence(folder: Path, repeats: int) -> tuple[list[Path], Path]:
    frames = sorted(folder.glob("f*.png"))
    motion = json.loads((folder / "motion.json").read_text())
    first = motion["first"]
    drawing, steps = frames[:first], frames[first:]
    seq: list[Path] = []
    for f in drawing:
        m = re.search(r"-h(\d+)\.png$", f.name)
        seq += [f] * max(1, round(int(m.group(1)) * FPS / 1000) if m else 1)
    if motion["cycle"] == "loop":
        cycle = steps[:-1]
    else:
        cycle = steps + steps[-2:0:-1]
    seq += cycle * repeats
    return seq, steps[0]


def run(*args: str) -> None:
    subprocess.run(args, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)


def build(folder: Path, name: str, crop: int, width: int, repeats: int) -> None:
    seq, still = sequence(folder, repeats)
    vf = f"crop=iw:ih-{crop}:0:0,scale={width}:-2:flags=lanczos" if crop else f"scale={width}:-2:flags=lanczos"
    with tempfile.TemporaryDirectory() as tmp:
        for i, f in enumerate(seq):
            shutil.copyfile(f, Path(tmp) / f"{i:05d}.png")
        src = ["-framerate", str(FPS), "-i", f"{tmp}/%05d.png", "-vf", vf, "-an"]
        run(
            "ffmpeg", "-y", *src,
            "-c:v", "libx264", "-preset", "veryfast", "-tune", "animation", "-crf", "22",
            "-pix_fmt", "yuv420p", "-movflags", "+faststart",
            str(OUT / f"rec-{name}.mp4"),
        )
        run(
            "ffmpeg", "-y", *src,
            "-c:v", "libvpx-vp9", "-crf", "34", "-b:v", "0", "-row-mt", "1",
            "-deadline", "good", "-cpu-used", "2", "-pix_fmt", "yuv420p",
            str(OUT / f"rec-{name}.webm"),
        )
    run("ffmpeg", "-y", "-i", str(still), "-vf", vf, "-quality", "90", str(OUT / f"rec-{name}-still.webp"))
    print(f"rec-{name}: {len(seq)} frames, {len(seq) / FPS:.1f} s")


def main() -> int:
    only = sys.argv[1:]
    unknown = [k for k in only if k not in RECORDINGS]
    if unknown:
        print(f"unknown recording {', '.join(unknown)}", file=sys.stderr)
        return 1
    wanted = {k: v for k, v in RECORDINGS.items() if not only or k in only}
    missing = [k for k in wanted if not (FRAMES / k / "motion.json").exists()]
    if missing:
        print(f"no recording for {', '.join(missing)}: run the recorder first", file=sys.stderr)
        return 1
    for folder, (name, crop, width, repeats) in wanted.items():
        build(FRAMES / folder, name, crop, width, repeats)
    for old in OUT.glob("rec-*.webp"):
        if not old.name.endswith("-still.webp"):
            old.unlink()
    return 0


if __name__ == "__main__":
    sys.exit(main())
