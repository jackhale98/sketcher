# Changelog

What changed in each release of Mechanical Sketchbook, newest first. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow [Semantic Versioning](https://semver.org/). Add notes under **Unreleased** as work lands; `pnpm release <version>` moves them under the new version (docs/project/releasing.md).

## [Unreleased]

The first release: sketch → measure → move → mechanism, in the browser and on the Supernote.

### Sketching and measuring

- Pen ink kept exactly as drawn, plus exact lines, circles and arcs that snap to ends, centres and length steps; erase, undo and redo; box and lasso selection.
- A real scale (Set scale on a line of known length, or a drawing scale for a new sketch) and live lengths, angles and positions while drawing; pinned measurements that follow every move.
- Layers to keep assemblies apart or compare options; pictures under the drawing; notes.

### Parts and mechanisms

- Make parts from ink; move, rotate, duplicate and sweep them, and read clearance — before any mechanism exists.
- Joints: pin, weld, ground, sliders, straight, curved and drawn slots, cams, gears, belts (open and crossed), rack and pinion, and ropes over pulleys (block and tackle, drums).
- Drive a joint and step or play through the motion; drag to explore; ghosts, point paths and plots; solver status that never hides a failure.
- Suggestions for parts, joints, gears, belts, racks, cams and slides from the drawing: each one offered, never applied by itself.

### Files and devices

- Works offline; every sketch saved on the device as you go, with snapshots to recover from.
- Project files (one self-contained `.mechsketch.json`), SVG and PDF exports with units and build details, point-path and position tables.
- Eleven hand-drawn sample mechanisms, a first-run welcome, and Help with every tool, gesture and shortcut.
- Phone, tablet and desktop layouts; keyboard paths and screen-reader names; checked against WCAG 2.2 AA.
- Supernote app (Android wrapper): the firmware pen, palm rejection, E Ink mode (black on white, motion in steps, a clean-screen flash), and project files in EXPORT/Sketcher for Supernote Cloud.

### Under the hood

- A Rust planar kinematics solver compiled to WASM, running in a worker; fixtures checked against closed forms and finite differences.
- A versioned project format with migrations and frozen test files; budgets for drawing, start-up and solving checked on every CI run.
- Free software under the GNU AGPL, version 3 or later.
