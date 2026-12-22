# Known limitations

What Mechanical Sketchbook does not do, or does only in part, as of the first release (M8). Things it never aims to do are in plan §2 (non-goals); this list is about what a user might reasonably expect and not find.

## Mechanisms

- **Kinematics only.** Positions, paths, speeds and accelerations; no forces, torques, gravity, inertia or motor sizing. A block and tackle shows the motion ratio, not the force it saves.
- **Ropes are always taut** and run over frictionless pulleys. A rope cannot go slack, so a load that would fall freely is not modelled.
- **No contact.** Parts pass through each other; clearance is measured and shown, but nothing pushes anything. A cam's follower is held on the cam: it never lifts off.
- **Ideal gears, belts and racks:** no backlash, slip, stretch or tooth geometry. Gears mesh at their pitch circles.
- **The end of an open drawn path or curved slot** is reported as a limit, and the motion carries on past it along the end's tangent (ADR-013). Whether it should stop there instead is an open owner question.
- **Clearance is between outlines.** A small part drawn wholly inside a larger one reads as the distance between their lines, not as an overlap: the app does not know which outlines are solid.
- **Planar only:** parts on different planes (layers) are stacked, not modelled in 3D.
- **Suggestions** cover parts, shapes, pins, gears, belts, racks, cams and slides, and miss some hand-drawn cases (recall baselines in docs/testing/recognition.md). They are only ever offered; nothing is applied without a tap.

## Drawing and editing

- **Undo does not survive a reload:** the sketch itself is saved continuously, but the undo history starts again.
- **One general constraint solver is out of scope:** a line's length or a circle's size can be typed, but not "make these tangent" or "keep these parallel".
- **The drawing needs a pointer.** Every action around it has a keyboard path, and screen readers get a summary of what is drawn, but drawing, selecting on the canvas and dragging parts take a mouse, finger or pen.

## Files and devices

- **Sketches live on the device** (in the browser's storage). There is no account or sync: project files move sketches between devices (on the Supernote, through EXPORT/Sketcher and Supernote Cloud).
- **One sketch open in two windows** is followed, not merged: a window with nothing unsaved shows what the other saved (its undo history starts again). If both change it at once, the second goes on as a copy, so nothing is overwritten.
- **Safari can clear a site's storage** after about a week without a visit, unless the site is added to the Home Screen. On iPhone and iPad, add Sketcher to the Home Screen, and export project files you care about.
- **Project files embed pictures as text** (base64), so a sketch with large photos makes a large file (ADR-007).
- **Offline after the first visit:** the app must load once online on each device and browser.
- **No CAD interchange:** exports are SVG, PDF and tables, not DXF or STEP.

## Supernote

- **The pen uses the Supernote firmware's own drawing path**, reached through an undocumented interface (ADR-010). A firmware update could change it; Settings → Pen ink switches back to the app's own ink.
- **No pictures under a drawing** on the Supernote (owner decision: not needed there).
- **The E Ink clean-screen flash** is done by the page (black, then white); the firmware's own refresh modes are not open to sideloaded apps.
- **Install and update by APK** from the Releases page; there is no store listing.

## Browsers and performance

- **Supported:** Chrome and Chromium-based browsers (Edge, Android, the Supernote app) fully; Safari (WebKit) and Firefox are checked for offline start, recovery and project files on every CI run (docs/project/releasing.md). Older browsers without service workers still run but do not work offline.
- **Performance budgets** (plan §14.4) are checked on every CI run on a desktop machine. On a mid-range phone and the Supernote, the solver budgets were met on the owner's iPhone; pan and zoom with 5,000 strokes still has to be measured on those devices (docs/testing/performance.md).
