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

### Fixed after an audit

- **Keeping work:** a stroke drawn just before the page closes is kept; drawing without a pause is still saved every few seconds, and a failed save is tried again; one sketch open in two windows no longer overwrites itself; a sketch is not left while it cannot be saved.
- **Sketches always open again:** an edit the format cannot hold is refused with the reason, deletes leave nothing pointing at what is gone, and sketches saved in that state by an earlier build are repaired on opening, saying what was changed. Ink is never touched.
- **Motion:** no stop reported where the motion carries on; ropes with overlapping or barely touched pulleys; a stopped solver is started again and says so; drags end cleanly when a solve fails.
- **Drawing:** nothing vanishes when zoomed far out; clearance reads the same in either order; Set scale keeps pins and joined paths together when a length was typed; Set origin takes notes and guides along; a gear's radius follows its circle.
- **iPad:** pinch and pan work again after the Pencil has been used (fingertips there were taken for a palm); quick Pencil strokes are no longer lost to Scribble or Safari's own gestures; a hand landing just before the pen leaves no mark and does not move the drawing; pinching works right after lifting the pen; pen pressure is kept when it starts late; touching the drawing finishes the field being typed in.
- **Interface:** Esc goes back to the Select tool (while something is half drawn it cancels that first); number fields take a decimal comma and put back what is not a number; messages show where you are looking; Space presses a button reached with the keyboard; Fit uses the space beside open panels; panels fit narrow phones.
- **Exports:** notes are not cut off, PDF text keeps its dashes, quotes and accents, and names in tables cannot run as spreadsheet formulas.

- **Supernote app:** strokes drawn in quick succession are all kept, also in large sketches; pen ink no longer flickers as a stroke ends; an export never replaces another sketch's file of the same name; fingers work again right after the pen taps a tool; Back closes what is open before it leaves the app; a page that cannot load offers Try again; cleaning the screen covers an open sheet.

### Under the hood

- A Rust planar kinematics solver compiled to WASM, running in a worker; fixtures checked against closed forms and finite differences.
- A versioned project format with migrations and frozen test files; budgets for drawing, start-up and solving checked on every CI run.
- Free software under the GNU AGPL, version 3 or later.
