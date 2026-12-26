/**
 * Editor state for the sketch view. Owns the history, spatial index, active tool, view,
 * selection, studies and autosave; the document itself lives in app-core's History (single
 * source of truth). UI components read reactive fields and call methods; they contain no geometry.
 */

import type { NativeInkMode } from './native-ink.ts';
import {
  AutosaveScheduler,
  bodyById,
  calibrateUnderlayCommand,
  createDocument,
  createSweepCommand,
  createTool,
  SelectTool,
  DEFAULT_SNAP,
  deletionClosure,
  dissolvePartCommand,
  entityBox,
  entities,
  evaluateAll,
  evaluateStudyWithSolver,
  isSuperseded,
  fitBox,
  pxPerMetre,
  History,
  InputRouter,
  makePartCommand,
  partsLeftEmpty,
  LOCKED_HINT,
  bodyPointToWorld,
  partBox,
  formatLength,
  rangeDialFor,
  dialTarget,
  refPoint,
  type RangeDial,
  addToPartCommand,
  MeasureTool,
  createDriveCommand,
  motionRangeCommand,
  jointLimitsCommand,
  JointTool,
  JOINT_MODES,
  groundPartCommand,
  newUnderlay,
  panBy,
  worldToScreen,
  partPivot,
  pathRefFor,
  PickTool,
  pointInUnderlay,
  rotatePoseAbout,
  applyViewHint,
  applyCommand,
  dimensionOnReference,
  scaleDimensionFor,
  setOriginCommand,
  SceneIndex,
  screenToWorld,
  calibrationReference,
  hitTest,
  snapPoint,
  unionBox,
  withPoses,
  worldEntity,
  zoomAbout,
  EMPTY_BOX,
  type CalibrationRequest,
  type Change,
  type Command,
  type Evaluated,
  type FingerMode,
  type MeasureMode,
  type JointMode,
  type NewDocumentOptions,
  type Point,
  type PointerSample,
  type Readout,
  type SaveStatus,
  type SnapSettings,
  type SolverApi,
  type StudyResult,
  type SweepSpec,
  type Tool,
  type ToolContext,
  type ToolName,
  type ViewTransform,
  type WorldSample,
  ulid,
  resizeCommand,
  joinShaftCommand,
  freeRopeBodies,
  freeFollower,
  duplicatePartCommand,
  switchJointCommand,
  sketchThumbnail,
  type Thumbnail,
  guideFollowerCommand,
  guideAlongRopeCommand,
  addNoteCommand,
  addLayerCommand,
  deleteLayerCommand,
  moveToLayerCommand,
  onLayer,
  reorderLayersCommand,
  suggestView,
  updateLayerCommand,
  useAlternativeCommand,
  DEFAULT_SHOW,
  type Show,
  recognize,
  acceptCommand,
  SuggestTool,
  type Suggestion,
  type AcceptOptions,
  projectFileText,
  readProjectFile,
  drawingSvg,
  snapshotPdf,
  exportShapes,
  shapesBox,
  type Shape,
  type StudyShapeOptions,
} from '@mechsketch/app-core';
import type {
  Layer,
  Body,
  Measurement,
  PathRef,
  Pose2,
  ProjectDocument,
  Underlay,
  UnitSettings,
} from '@mechsketch/schema';
import { SCHEMA_VERSION } from '@mechsketch/schema';
import {
  ChangedElsewhere,
  copyTitle,
  requestPersistence,
  Store,
  TRASH_DAYS,
  type DocSummary,
  type TrashSummary,
} from './persist/db.ts';
import { startSolver } from './solver/index.ts';
import { download, fileName } from './download.ts';
import { nativeFiles, saveNative } from './native-files.ts';
import { sampleUrl, type Sample } from './samples.ts';
import type { LoadResult } from './persist/db.ts';

/** A sketch that could not be opened, kept as stored (plan §12). */
export interface KeptCopy {
  seq: number;
  title: string;
  reason: string;
  /** ISO time it was set aside. */
  at: string;
  /** Saved by a newer version of the app (not damaged). */
  newer: boolean;
}

/** What to tell people when a stored sketch could not be opened. */
function recoveredNotice(r: NonNullable<LoadResult['recovered']>): string {
  const what = r.newer
    ? 'This sketch was saved by a newer version of the app, so this one cannot open it'
    : 'The saved sketch could not be read';
  const instead =
    r.from === 'snapshot'
      ? `an earlier copy from ${new Date(r.snapshotAt!).toLocaleString()} was opened`
      : 'a new sketch was started';
  const kept = r.newer
    ? 'It is kept as it was: update the app, or save that copy from the sketch list.'
    : 'The unreadable copy is kept in the sketch list.';
  return `${what}; ${instead}. ${kept}`;
}

/** What to tell people when a stored sketch or file had small damage that was put right. */
function repairedNotice(repaired: readonly string[]): string {
  return `This sketch was damaged and has been repaired. ${repaired.join(' ')}`;
}

/** Canvas px covered at each side. */
export interface Insets {
  left: number;
  right: number;
  top: number;
  bottom: number;
}
import { build } from './version.ts';
import { MechanismSession } from './mechanism-session.svelte.ts';
import { einkDetected as detectEink, einkOn, type EinkPref } from './eink.ts';

export interface Prefs {
  snap: SnapSettings;
  fingerMode: FingerMode;
  /** 'strokeEnd' suits E Ink: readouts update when a gesture ends (plan §13.1). */
  readoutTiming: 'live' | 'strokeEnd';
  inkWidthPx: number;
  /** What the sheet shows, by kind (M6). */
  show: Show;
  /** Android wrapper only: who shows pen ink while drawing (ADR-010). */
  nativeInk: NativeInkMode;
  /** E Ink display profile (plan §13.4): automatic, on or off. */
  eink: EinkPref;
  /** E Ink: flash the screen clean when a sketch opens and when a full sheet closes. */
  einkClean: boolean;
  /** The first-run welcome has been seen (M8). */
  welcomed: boolean;
}

export const DEFAULT_PREFS: Prefs = {
  show: DEFAULT_SHOW,
  snap: DEFAULT_SNAP,
  fingerMode: 'auto',
  readoutTiming: 'live',
  inkWidthPx: 2,
  nativeInk: 'firmware',
  eink: 'auto',
  einkClean: true,
  welcomed: false,
};

export const TOOL_HINTS: Record<ToolName, string> = {
  select: 'Tap to select · drag a part to move it · drag a box around items',
  pen: 'Draw freehand',
  line: 'Drag a line, or tap two points',
  circle: 'Drag from the centre out',
  arc: 'Drag from the centre to the start point',
  erase: 'Drag over ink or geometry to erase',
  measure: 'Tap points to pin a measurement',
  joint: 'Tap where parts join',
  suggest: 'Tap a suggestion to accept, change or dismiss it',
  calibrate: 'Tap a line or stroke of known length, or draw one',
  pick: 'Tap a point',
};

export type PanelTab = 'layers' | 'measurements' | 'studies' | 'images';

const EMPTY: ReadonlySet<string> = new Set();

export interface ImageCalibration {
  underlayId: string;
  a: Point;
  b: Point;
  currentLength: number;
}

export type MenuTarget =
  { kind: 'canvas' } | { kind: 'entity'; id: string; line: boolean } | { kind: 'part'; id: string };

export interface ContextMenuState {
  /** CSS px relative to the canvas. */
  x: number;
  y: number;
  /** World point under the pointer, snapped to the nearest key point when close. */
  at: Point;
  target: MenuTarget;
}

export class Editor {
  doc = $state.raw<ProjectDocument>(createDocument());
  view = $state.raw<ViewTransform>({
    centerX: 0,
    centerY: 0,
    zoom: 1,
    metresPerCssPx: 0.00025,
    width: 0,
    height: 0,
  });
  toolName = $state<ToolName>('pen');
  measureMode = $state<MeasureMode>('distance');
  jointMode = $state<JointMode>('pin');
  selection = $state.raw<ReadonlySet<string>>(EMPTY);
  /** Touch "Select more": taps and boxes add to the selection, as Shift does with a mouse. */
  multiSelect = $state(false);
  /** Bumped by a double tap on an item: the phone sheet opens its details. */
  detailsRequest = $state(0);
  /** Bumped when Make part (or Add to part) runs: the details fold, so the next line stays in reach. */
  partMade = $state(0);
  /** A select-tool drag is under way: the phone sheet steps out of the way. */
  dragging = $state(false);
  /** Bumped whenever the tool preview changes, to redraw the overlay. */
  overlayTick = $state(0);
  readout = $state.raw<Readout | null>(null);
  lastReadout = $state.raw<Readout | null>(null);
  hint = $state(TOOL_HINTS.pen);
  canUndo = $state(false);
  canRedo = $state(false);
  undoLabel = $state<string | null>(null);
  redoLabel = $state<string | null>(null);
  saveStatus = $state<SaveStatus | 'unavailable'>('saved');
  saveError = $state<string | null>(null);
  notice = $state<string | null>(null);
  pendingCalibration = $state.raw<CalibrationRequest | null>(null);
  pendingImageCalibration = $state.raw<ImageCalibration | null>(null);
  prefs = $state<Prefs>(structuredClone(DEFAULT_PREFS));
  /** The Supernote app, or a screen that reports slow updates (what "Automatic" picks). */
  einkDetected = $state(detectEink());
  /** The E Ink display profile is on. */
  readonly eink = $derived(einkOn(this.prefs.eink, this.einkDetected));
  /** Readouts follow the pointer, or (E Ink, or by choice) show when a stroke ends (plan §13.1). */
  readonly readoutLive = $derived(this.prefs.readoutTiming === 'live' && !this.eink);
  ready = $state(false);
  /** A new install: nothing saved yet and the welcome not seen (M8). */
  firstRun = $state(false);
  /** Ids hidden while a tool runs (eraser preview). */
  hidden = $state.raw<ReadonlySet<string>>(EMPTY);
  /** Part being dragged, and image being dragged (not yet committed). */
  posePreview = $state.raw<{ bodyId: string; pose: Pose2 } | null>(null);
  underlayPreview = $state.raw<Underlay | null>(null);
  /** User-set rotation centres per part (session only). */
  pivots = $state.raw<ReadonlyMap<string, Point>>(new Map());
  panel = $state<PanelTab | null>(null);
  /** Open context menu (desktop right-click): screen position and what was under it. */
  menu = $state.raw<ContextMenuState | null>(null);
  sweepFor = $state<string | null>(null);
  activeStudyId = $state<string | null>(null);
  studyResult = $state.raw<StudyResult | null>(null);
  studyIndex = $state(0);
  /** A study evaluation is running in the solver worker. */
  studyBusy = $state(false);
  private solver: SolverApi | null = null;
  /** Increments per evaluation; a result from an older one is dropped. */
  private studyRun = 0;
  /** The live mechanism: status, degrees of freedom, drag-to-explore. */
  readonly mechanism = new MechanismSession(
    () => this.solverApi(),
    (cmd, label) => this.execute(cmd, label),
    (why) => (this.notice = `The mechanism could not be moved: ${why}`),
  );
  /** Loaded underlay images by blob id. */
  images = $state.raw<ReadonlyMap<string, HTMLImageElement>>(new Map());

  /** The document as displayed: committed state plus drag previews and the study sample pose. */
  displayDoc = $derived.by(() => {
    let d = this.doc;
    const poses = new Map<string, Pose2>();
    // Every part the study moves, at the current sample (a gap shows the stored poses).
    const frame = this.studyResult?.frames[this.studyIndex];
    if (frame) for (const [id, p] of frame) poses.set(id, p);
    // A mechanism drag in progress shows its solved poses.
    const dragged = this.mechanism.poses;
    if (dragged) for (const [id, p] of dragged) poses.set(id, p);
    if (this.posePreview) poses.set(this.posePreview.bodyId, this.posePreview.pose);
    d = withPoses(d, poses);
    const u = this.underlayPreview;
    if (u) d = { ...d, underlays: d.underlays.map((x) => (x.id === u.id ? u : x)) };
    return d;
  });

  /** Measurement values for the displayed document. */
  evaluated = $derived.by((): Map<string, Evaluated> => evaluateAll(this.displayDoc));

  readonly index = new SceneIndex();
  readonly router: InputRouter;
  /** The view when touches last began to pan or zoom. */
  private viewBefore: ViewTransform | null = null;
  tool: Tool = createTool('pen');
  private history = new History(this.doc);
  private store = new Store();
  private autosave: AutosaveScheduler<ProjectDocument>;
  private persistAsked = false;
  private loadingImages = new Set<string>();
  /** Images that could not be read, already said (not tried again). */
  private unreadImages = new Set<string>();
  /** modifiedAt of the document as last read from or written to storage. */
  private savedAt = '';
  /** Canvas px that panels cover at each side now (the shell measures them). */
  covered: (() => Partial<Insets>) | null = null;

  constructor() {
    this.index.sync(this.doc);
    this.autosave = new AutosaveScheduler<ProjectDocument>(
      async (doc) => {
        try {
          await this.store.save(doc);
          this.savedAt = doc.modifiedAt;
        } catch (e) {
          if (!(e instanceof ChangedElsewhere)) throw e;
          await this.settle(e.how, doc);
        }
        // Ask once to keep the storage, without waiting: Firefox answers through a prompt, and a
        // save that waited for it would hold up every save after it.
        if (!this.persistAsked) {
          this.persistAsked = true;
          void requestPersistence();
        }
      },
      (s) => {
        this.saveStatus = s;
        this.saveError = s === 'error' ? describeError(this.autosave?.lastError) : null;
      },
    );
    this.store.onSavedElsewhere = (id) => {
      if (id === this.doc.id) void this.catchUp();
    };
    this.router = new InputRouter({
      toolDown: (p) => this.toolEvent(() => this.tool.down(this.ctx(), this.world(p))),
      toolMove: (ps) =>
        this.toolEvent(() =>
          this.tool.move(
            this.ctx(),
            ps.map((p) => this.world(p)),
          ),
        ),
      toolUp: (p, reason) =>
        this.toolEvent(() => {
          const r = this.tool.readout;
          this.tool.up(this.ctx(), p ? this.world(p) : null, reason);
          const after = this.tool.readout;
          if (after || r) this.lastReadout = after ?? r;
        }),
      toolAbort: () => this.toolEvent(() => this.tool.abort(this.ctx())),
      hover: (p) => this.toolEvent(() => this.tool.hover(this.ctx(), this.world(p))),
      pan: (dx, dy) => this.setView(panBy(this.view, dx, dy)),
      zoom: (f, cx, cy) => this.setView(zoomAbout(this.view, cx, cy, f)),
      viewGestureStart: () => (this.viewBefore = this.view),
      viewGestureUndo: () => {
        const { width, height } = this.view;
        if (this.viewBefore) this.setView({ ...this.viewBefore, width, height });
      },
      wantsTap: () => this.tool.wantsTap,
    });
  }

  // ---------- lifecycle ----------

  async init(): Promise<void> {
    if (!this.store.available) {
      this.saveStatus = 'unavailable';
      this.ready = true;
      return;
    }
    try {
      await this.store.open();
      const prefs = await this.store.getPrefs<Prefs>();
      if (prefs)
        this.prefs = {
          ...structuredClone(DEFAULT_PREFS),
          ...prefs,
          snap: { ...DEFAULT_SNAP, ...prefs.snap },
          show: { ...DEFAULT_SHOW, ...prefs.show },
        };
      this.router.fingerMode = this.prefs.fingerMode;
      this.applyShow();
      const loaded = await this.store.loadCurrent();
      if (loaded) this.show(loaded);
      else {
        this.firstRun = !this.prefs.welcomed;
        this.autosave.schedule(this.docForSave());
      }
    } catch (e) {
      this.saveStatus = 'unavailable';
      this.saveError = describeError(e);
    }
    this.ready = true;
    // Start-up time, for DevTools and the performance tests (plan §14.4: cold offline start < 2 s).
    performance.mark?.('sketcher:ready');
  }

  /** Save now. False when something could not be saved. */
  flush(): Promise<boolean> {
    if (this.saveStatus === 'unavailable') return Promise.resolve(false);
    return this.autosave.flush();
  }

  /** The page is hidden or closing: finish the gesture and save, in a way that outlives the page. */
  interrupt(): void {
    this.router.interrupt();
    if (this.saveStatus !== 'unavailable' && this.autosave.hasUnsaved)
      this.store.saveOnLeave(this.docForSave());
    void this.flush();
  }

  // ---------- the same sketch in several windows ----------

  /** Another window saved this sketch: show its version when nothing here is unsaved. */
  async catchUp(): Promise<void> {
    if (!this.ready || this.saveStatus === 'unavailable') return;
    // A gesture or an unsaved change here: the next save finds the difference and settles it.
    if (this.router.toolActive || this.autosave.hasUnsaved) return;
    try {
      await this.takeOver(await this.store.newerCopy(this.doc.id));
    } catch {
      // Not readable now: the next save compares again.
    }
  }

  /** Show the version another window saved, unless this one was edited while it was read. */
  private takeOver(newer: { doc: ProjectDocument; rev: number } | null): boolean {
    if (!newer || newer.doc.id !== this.doc.id || this.doc.modifiedAt !== this.savedAt) return false;
    this.store.accept(newer.doc.id, newer.rev);
    // Only its view was saved: nothing to show, and undo stays.
    if (newer.doc.modifiedAt === this.savedAt && newer.doc.title === this.doc.title) return true;
    const { centerX, centerY, zoom } = this.view;
    this.resetTo(newer.doc);
    this.view = { ...this.view, centerX, centerY, zoom };
    return true;
  }

  /**
   * A save was refused because another window changed or deleted this sketch. Nothing is
   * overwritten: without edits here its version is shown, with edits this one goes on as a copy.
   */
  private async settle(how: 'changed' | 'deleted', saving: ProjectDocument): Promise<void> {
    const edited = this.doc.modifiedAt !== this.savedAt;
    if (how === 'deleted') {
      if (edited) {
        await this.store.save(saving, { recreate: true });
        this.savedAt = saving.modifiedAt;
      } else
        this.notice = `“${this.doc.title}” was deleted in another window (it is in Recently deleted). Changing it here keeps it.`;
      return;
    }
    if (!edited) {
      const newer = await this.store.newerCopy(this.doc.id);
      if (this.takeOver(newer)) {
        // Only the view was waiting to be saved: save it with the version now shown.
        this.scheduleSave();
        return;
      }
    }
    const was = this.doc.title;
    this.doc = this.history.adopt({ id: ulid(), title: copyTitle(was) });
    this.scheduleSave();
    this.notice = `“${was}” was also changed in another window. Your version goes on here as “${this.doc.title}”; the other one is in the sketch list.`;
  }

  // ---------- view ----------

  resize(width: number, height: number): void {
    this.view = { ...this.view, width, height };
  }

  setView(v: ViewTransform): void {
    this.view = v;
    this.scheduleSave();
  }

  zoomBy(factor: number, cx = this.view.width / 2, cy = this.view.height / 2): void {
    this.setView(zoomAbout(this.view, cx, cy, factor));
  }

  resetZoom(): void {
    this.setView({ ...this.view, zoom: 1 });
  }

  /** Show the whole drawing in the part of the canvas no panel covers (measured, unless given). */
  fit(covered: Partial<Insets> = this.covered?.() ?? {}): void {
    let box = EMPTY_BOX;
    for (const e of entities(this.doc)) box = unionBox(box, entityBox(worldEntity(this.doc, e)));
    if (!(box.minX <= box.maxX)) {
      this.setView({ ...this.view, centerX: 0, centerY: 0, zoom: 1 });
      return;
    }
    const pad = 0.05 * Math.max(box.maxX - box.minX, box.maxY - box.minY, 1e-6);
    // Never less than 30 % of the canvas each way, however much is covered.
    const share = (a = 0, b = 0, size: number): [number, number] => {
      const k = Math.min(1, (0.7 * size) / Math.max(a + b, 1e-9));
      return [a * k, b * k];
    };
    const [left, right] = share(covered.left, covered.right, this.view.width);
    const [top, bottom] = share(covered.top, covered.bottom, this.view.height);
    const v = fitBox(
      { ...this.view, height: this.view.height - top - bottom, width: this.view.width - left - right },
      { minX: box.minX - pad, minY: box.minY - pad, maxX: box.maxX + pad, maxY: box.maxY + pad },
      32,
    );
    const fitted = { ...v, height: this.view.height, width: this.view.width, zoom: Math.min(v.zoom, 8) };
    // The free area's middle is off the canvas's: move the centre to match.
    const k = pxPerMetre(fitted);
    this.setView({
      ...fitted,
      centerX: fitted.centerX - (left - right) / 2 / k,
      centerY: fitted.centerY - (bottom - top) / 2 / k,
    });
  }

  /**
   * Pan up just enough to show the selected part above a panel whose top edge is at `bottomPx`,
   * when the panel would hide its middle (a covered edge is not worth the drawing moving).
   * Returns what puts the view back when the panel closes, unless it was moved since.
   */
  revealSelection(bottomPx: number): () => void {
    const id = this.selectedPart();
    if (!id) return () => {};
    const box = partBox(this.displayDoc, id);
    if (!(box.minX <= box.maxX)) return () => {};
    const low = worldToScreen(this.view, box.minX, box.minY).y;
    const high = worldToScreen(this.view, box.minX, box.maxY).y;
    if ((low + high) / 2 < bottomPx) return () => {};
    return this.showAbove(low, high, bottomPx);
  }

  /** Pan up just enough for what spans `high` to `low` (px down the canvas) to clear `bottomPx`. */
  private showAbove(low: number, high: number, bottomPx: number): () => void {
    const over = low + 16 - bottomPx;
    if (over <= 0) return () => {};
    const before = this.view;
    this.setView(panBy(before, 0, -Math.min(over, Math.max(0, high - 60))));
    const moved = this.view;
    return () => {
      if (this.view === moved) this.setView(before);
    };
  }

  get zoomPercent(): number {
    return Math.round(this.view.zoom * 100);
  }

  // ---------- tools ----------

  setTool(name: ToolName): void {
    this.ropeOffer = null;
    this.camOffer = null;
    if (name === 'pick') return;
    // The Joint and Suggest tools work on taps, not the selection; an open inspector would hide the parts.
    if (name === 'joint' || name === 'suggest') this.selection = EMPTY;
    this.selectedSuggestion = null;
    this.pendingNote = null;
    this.useTool(
      name === 'measure'
        ? new MeasureTool(this.measureMode)
        : name === 'joint'
          ? new JointTool(this.jointMode)
          : name === 'suggest'
            ? new SuggestTool(
                () => this.suggestions,
                (id) => (this.selectedSuggestion = id),
              )
            : createTool(name),
    );
    if (this.tool instanceof SelectTool) this.tool.area = this.selectArea;
  }

  // ---------- drawing layers (M6, ADR-016) ----------

  /** The layer new drawing goes on (not saved: the top usable layer when unset or gone). */
  activeLayerId = $state<string | null>(null);
  get activeLayer(): Layer | undefined {
    const ls = this.doc.layers ?? [];
    const usable = (l: Layer) => l.visible && !l.locked;
    return (
      ls.find((l) => l.id === this.activeLayerId && usable(l)) ?? [...ls].reverse().find(usable) ?? ls.at(-1)
    );
  }

  setActiveLayer(id: string): void {
    this.activeLayerId = id;
  }

  addLayer(): void {
    const r = addLayerCommand(this.doc);
    if (this.execute(r.command, 'Add layer')) this.activeLayerId = r.id;
  }

  updateLayer(id: string, patch: Partial<Omit<Layer, 'id'>>, label = 'Change layer'): void {
    const c = updateLayerCommand(this.doc, id, patch);
    if (c) this.execute(c, label);
  }

  useAlternative(id: string): void {
    const c = useAlternativeCommand(this.doc, id);
    if (c) this.execute(c, 'Use this option');
  }

  moveLayer(id: string, by: -1 | 1): void {
    const c = reorderLayersCommand(this.doc, id, by);
    if (c) this.execute(c, 'Reorder layers');
  }

  deleteLayer(id: string): void {
    const c = deleteLayerCommand(this.doc, id);
    if (!c) {
      this.notice = 'A sketch keeps at least one layer.';
      return;
    }
    if (this.execute(c, 'Delete layer') && this.activeLayerId === id) this.activeLayerId = null;
  }

  /** Move the selection (parts with all their geometry) to a layer. */
  moveSelectionToLayer(id: string): void {
    const c = moveToLayerCommand(this.doc, this.selection, id);
    if (c) this.execute(c, 'Move to layer');
  }

  // ---------- notes (M6) ----------

  /** Note mode: where the next note goes, while its text is typed. */
  pendingNote = $state<{ at: Point; bodyId: string | null } | null>(null);

  addNote(text: string): boolean {
    const p = this.pendingNote;
    if (!p) return false;
    const r = addNoteCommand(this.doc, p.at, text, p.bodyId);
    if (!r || !this.execute(r.command, 'Add note')) return false;
    this.pendingNote = null;
    return true;
  }

  setNoteText(id: string, text: string): void {
    const a = this.doc.annotations?.find((x) => x.id === id);
    const t = text.trim().slice(0, 500);
    if (!a || !t || t === a.text) return;
    this.execute({ type: 'replace', items: { annotations: [{ ...a, text: t }] } }, 'Edit note');
  }

  /** Show or hide a kind of thing (saved with the device's settings). */
  setShow(key: keyof Show, on: boolean): void {
    this.prefs.show = { ...this.prefs.show, [key]: on };
    this.savePrefs();
    this.applyShow();
  }

  /** Hidden ink and geometry leave the index too: not drawn, not tapped, not snapped to. */
  private applyShow(): void {
    this.index.hide = { stroke: !this.prefs.show.ink, primitive: !this.prefs.show.geometry };
    this.layersTick++;
  }
  /** Bumped when layers change (the canvas redraws). */
  layersTick = $state(0);

  /** Dragging on empty sheet with Select: a box, or a freehand lasso (hold the Select button). */
  selectArea = $state<'box' | 'lasso'>('box');
  /** Select needs no tool card unless it has something to say (selecting more, a prompt). */
  quietCard = $state(false);
  setSelectArea(a: 'box' | 'lasso'): void {
    this.selectArea = a;
    if (this.tool instanceof SelectTool) this.tool.area = a;
    this.syncTool();
  }

  // ---------- suggestions (M6, ADR-015) ----------

  /** Suggestions dismissed this session (not saved). */
  dismissed = $state.raw<ReadonlySet<string>>(new Set());
  showDismissed = $state(false);
  selectedSuggestion = $state<string | null>(null);
  /** Recognition of the committed document, while the Suggest tool is out. */
  recognition = $derived(
    this.toolName === 'suggest' ? recognize(suggestView(this.doc, this.activeLayer?.id ?? null)) : null,
  );
  /** What the overlay shows and taps can pick. */
  suggestions = $derived(
    (this.recognition?.suggestions ?? []).filter((s) => this.showDismissed || !this.dismissed.has(s.id)),
  );
  /** Joint suggestions left out because they would lock the mechanism. */
  get lockingCount(): number {
    return this.recognition?.locking.length ?? 0;
  }
  get suggestion(): Suggestion | null {
    return this.suggestions.find((s) => s.id === this.selectedSuggestion) ?? null;
  }
  get dismissedCount(): number {
    return (this.recognition?.suggestions ?? []).filter((s) => this.dismissed.has(s.id)).length;
  }

  /** Rope mode: the last stop tapped is a circle, so the rope can end on it as a drum. */
  ropeDrumReady = $state(false);
  /** A joint tap that landed on loose ink: offer to make it parts and join them. */
  looseOffer = $state.raw<{ sample: WorldSample; ids: string[] } | null>(null);

  /**
   * Make each loose item under the failed joint tap its own part, then make the same tap again:
   * one undo step ("Make parts and pin").
   */
  partsThenJoint(): void {
    const o = this.looseOffer;
    if (!o || !(this.tool instanceof JointTool)) return;
    const depth = this.history.depth;
    let made = 0;
    for (const id of o.ids) {
      const r = makePartCommand(this.doc, [id]);
      if (r && this.execute(r.command, 'Make part')) made++;
    }
    if (!made) return;
    const before = this.history.depth;
    this.tool.up(this.ctx(), o.sample, 'up');
    const joined = this.history.depth > before;
    const mode = JOINT_MODES.find((m) => m.mode === this.jointMode)?.label.toLowerCase() ?? 'joint';
    this.history.mergeLast(
      this.history.depth - depth,
      joined ? `Make part${made > 1 ? 's' : ''} and ${mode}` : `Make part${made > 1 ? 's' : ''}`,
    );
    this.undoLabel = this.history.undoLabel;
    this.syncTool();
  }

  /** After a rope: parts on it that only ropes hold, which "Guide along the rope" can steady. */
  ropeOffer = $state<{ jointId: string; bodies: string[] } | null>(null);

  private offerRopeGuides(jointId: string): void {
    const bodies = freeRopeBodies(this.doc, jointId);
    this.ropeOffer = bodies.length ? { jointId, bodies } : null;
  }

  /** Guide a free part along the rope's pull (one undo step); `null` leaves them free. */
  guideAlongRope(bodyId: string | null): void {
    const o = this.ropeOffer;
    if (!o) return;
    if (bodyId === null) {
      this.ropeOffer = null;
      this.camOffer = null;
      return;
    }
    try {
      this.execute(guideAlongRopeCommand(this.doc, o.jointId, bodyId).command, 'Guide along the rope');
      const rest = freeRopeBodies(this.doc, o.jointId);
      this.ropeOffer = rest.length ? { jointId: o.jointId, bodies: rest } : null;
    } catch (e) {
      this.notice = describeError(e);
    }
  }

  /** A cam whose follower nothing else holds: offer a straight guide toward the cam. */
  camOffer = $state<{ jointId: string; follower: string } | null>(null);

  /** Guide the cam's follower in a straight line toward the cam (one undo step), or leave it. */
  guideFollower(guide: boolean): void {
    const o = this.camOffer;
    this.camOffer = null;
    if (!o || !guide) return;
    try {
      this.execute(guideFollowerCommand(this.doc, o.jointId).command, 'Guide the follower');
    } catch (e) {
      this.notice = describeError(e);
    }
  }

  /** Rope mode: end the rope on the drum just tapped. */
  finishRopeOnDrum(): void {
    if (!(this.tool instanceof JointTool)) return;
    const r = this.tool.finishRopeOnDrum(this.doc);
    if (typeof r === 'string') {
      this.notice = r;
      return;
    }
    this.execute(r.command, 'Add rope');
    this.offerRopeGuides(r.jointId);
  }

  /** Accept one suggestion as one undo step (a pin with its parts, a part, or a shape). */
  acceptSuggestion(id: string, opts: AcceptOptions = {}): boolean {
    const s = this.recognition?.suggestions.find((x) => x.id === id);
    if (!s) return false;
    try {
      const { command, label } = acceptCommand(this.doc, s, this.recognition!.suggestions, opts);
      this.selectedSuggestion = null;
      return this.execute(command, label);
    } catch (e) {
      this.notice = describeError(e);
      return false;
    }
  }

  /** Accept every shown suggestion in one undo step: parts and shapes first, then joints. */
  acceptAllSuggestions(): void {
    let d = this.doc;
    const commands: Command[] = [];
    const shown = new Set(this.suggestions.map((s) => s.id));
    const joint = (s: Suggestion) => s.kind !== 'part' && s.kind !== 'shape';
    const order = [...this.suggestions].sort((a, b) => Number(joint(a)) - Number(joint(b)));
    let n = 0;
    for (const s0 of order) {
      const all = recognize(d).suggestions;
      const s = all.find((x) => x.id === s0.id);
      if (!s || !shown.has(s.id)) continue;
      try {
        const { command } = acceptCommand(d, s, all);
        d = applyCommand(d, command).doc;
        commands.push(command);
        n++;
      } catch {
        // Covered by an earlier accept (its parts were already made): nothing more to do.
      }
    }
    if (!commands.length) return;
    this.selectedSuggestion = null;
    this.execute({ type: 'batch', commands }, `Accept ${n} suggestion${n === 1 ? '' : 's'}`);
  }

  dismissSuggestion(id: string): void {
    this.dismissed = new Set([...this.dismissed, id]);
    this.selectedSuggestion = null;
  }

  restoreSuggestion(id: string): void {
    const next = new Set(this.dismissed);
    next.delete(id);
    this.dismissed = next;
  }

  /** Called when the pick under way ends without its points; `back`: by Escape or Cancel. */
  private onPickCancel: ((back: boolean) => void) | null = null;

  /** Ask for points on the canvas. `cancelled` runs if another tool (or Escape) ends it first. */
  private pick(
    prompts: string[],
    done: (points: Point[]) => void,
    cancelled: ((back: boolean) => void) | null = null,
  ): void {
    this.useTool(
      new PickTool(prompts, (points) => {
        this.onPickCancel = null;
        done(points);
      }),
    );
    this.onPickCancel = cancelled;
  }

  private useTool(t: Tool): void {
    const cancelled = this.onPickCancel;
    this.onPickCancel = null;
    if (this.router.toolActive) this.router.interrupt();
    this.tool.escape(this.ctx());
    this.tool = t;
    this.toolName = t.name;
    this.readout = null;
    this.hidden = EMPTY;
    this.posePreview = null;
    this.underlayPreview = null;
    this.syncTool();
    cancelled?.(false);
  }

  setJointMode(mode: JointMode): void {
    this.jointMode = mode;
    if (this.tool instanceof JointTool) {
      this.tool.setMode(mode);
      this.syncTool();
    } else this.setTool('joint');
  }

  /**
   * Right-click "Pin here" / "Weld here": the Joint tool's one tap at that spot (the parts that
   * meet there, or the part and the ground). The Joint tool stays on, so its card shows the result.
   */
  jointHere(mode: 'pin' | 'weld', x: number, y: number): void {
    this.setJointMode(mode);
    const sample = this.world({ id: 0, kind: 'mouse', x, y, t: performance.now(), pressure: 0, button: 0 });
    this.tool.up(this.ctx(), sample, 'up');
    this.syncTool();
  }

  /** Fix a part to the ground where it is (a weld at its pivot). */
  groundPart(bodyId: string): void {
    try {
      const { command } = groundPartCommand(this.doc, bodyId);
      this.execute(command, 'Fix to ground');
    } catch (e) {
      this.notice = describeError(e);
    }
  }

  /** Drive a joint: a driver from its current coordinate and a motion study, opened. */
  driveJoint(jointId: string): void {
    // A locked linkage (a triangle) cannot be driven: say so instead of making a motion that fails.
    const st = this.mechanism.status;
    if (st && st.assembled && !st.problem && st.dof <= st.drivers) {
      this.notice =
        st.dof === 0
          ? `This joint cannot turn: the joints hold the parts in place (0 degrees of freedom). ${LOCKED_HINT}`
          : 'Every free motion of the mechanism is already driven.';
      return;
    }
    const r = createDriveCommand(this.doc, { jointId });
    if (typeof r === 'string') {
      this.notice = r;
      return;
    }
    if (this.execute(r.command, 'Drive joint')) this.openStudy(r.studyId);
  }

  /** Stop driving a joint: its drive and the motion that plays it go (one undo step). */
  undriveJoint(jointId: string): void {
    const drivers = this.doc.model.drivers.filter((d) => d.jointId === jointId && d.purpose === 'mechanism');
    if (!drivers.length) return;
    const ids = deletionClosure(
      this.doc,
      drivers.map((d) => d.id),
    );
    const closing = this.activeStudyId && ids.has(this.activeStudyId);
    if (this.execute({ type: 'remove', ids: [...ids] }, 'Stop driving') && closing) this.closeStudy();
  }

  /** Change a motion's range (radians or metres) and steps. */
  setMotionRange(studyId: string, from: number, to: number, steps: number): boolean {
    const cmd = motionRangeCommand(this.doc, studyId, { from, to, steps });
    if (typeof cmd === 'string') {
      this.notice = cmd;
      return false;
    }
    return this.execute(cmd, 'Change motion range');
  }

  /** Set or clear a joint's range limits (radians or metres). */
  setJointLimits(jointId: string, limits: { min?: number; max?: number } | null): boolean {
    try {
      return this.execute(
        jointLimitsCommand(this.doc, jointId, limits),
        limits ? 'Set joint range' : 'Clear joint range',
      );
    } catch (e) {
      this.notice = describeError(e);
      return false;
    }
  }

  /**
   * Set a joint's range from the dial: its limits, and for a driven joint the motion too, from
   * `from` to `to` (which keeps the direction the handles were set in). One undo step.
   */
  setJointRange(jointId: string, from: number, to: number): boolean {
    if (!(Number.isFinite(from) && Number.isFinite(to)) || from === to) {
      this.notice = 'The range needs two different ends.';
      return false;
    }
    try {
      const commands: Command[] = [
        jointLimitsCommand(this.doc, jointId, { min: Math.min(from, to), max: Math.max(from, to) }),
      ];
      const after = applyCommand(this.doc, commands[0]!).doc;
      for (const d of after.model.drivers.filter((x) => x.jointId === jointId && x.purpose === 'mechanism')) {
        const st = after.studies.find((x) => x.kind === 'motion' && x.driverIds[0] === d.id);
        if (!st) continue;
        const m = motionRangeCommand(after, st.id, { from, to, steps: st.steps });
        if (typeof m !== 'string') commands.push(m);
      }
      return this.execute({ type: 'batch', commands }, 'Set joint range');
    } catch (e) {
      this.notice = describeError(e);
      return false;
    }
  }

  /** The range dial: open for one joint, with the mechanism previewed as its handles move. */
  rangeDial = $state.raw<RangeDial | null>(null);

  openRangeDial(jointId: string): void {
    const d = rangeDialFor(this.doc, jointId);
    if (typeof d === 'string') {
      this.notice = d;
      return;
    }
    this.closeRangeDial();
    this.rangeDial = d;
    if (this.mechanism.isJointed(this.doc, d.bodyId)) this.mechanism.begin(this.doc, d.bodyId, d.grab);
  }

  /**
   * Keep the dial's joint and the part's sweep in sight above a panel whose top edge is at
   * `bottomPx` (canvas CSS px): pans the view up when the panel would hide them.
   */
  revealRangeDial(bottomPx: number): void {
    const d = this.rangeDial;
    if (!d) return;
    const reach = Math.hypot(d.grab.x - d.centre.x, d.grab.y - d.centre.y) || 0.01;
    const low = worldToScreen(this.view, d.centre.x, d.centre.y - reach).y;
    const high = worldToScreen(this.view, d.centre.x, d.centre.y + reach).y;
    this.showAbove(low, high, bottomPx);
  }

  /** Show the mechanism with the dial's joint at coordinate `c` (a preview; nothing is saved). */
  previewRange(c: number): void {
    const d = this.rangeDial;
    if (d && this.mechanism.dragging) this.mechanism.move(dialTarget(d, c));
  }

  closeRangeDial(): void {
    if (!this.rangeDial) return;
    this.rangeDial = null;
    this.mechanism.end(() => this.doc, false);
  }

  /** Delete a mechanism joint (and any driver on it, with its studies). */
  deleteJoint(jointId: string): void {
    const ids = deletionClosure(this.doc, [jointId]);
    this.execute({ type: 'remove', ids: [...ids] }, 'Delete joint');
  }

  setMeasureMode(mode: MeasureMode): void {
    this.measureMode = mode;
    if (this.tool instanceof MeasureTool) {
      this.tool.setMode(mode);
      this.syncTool();
    } else this.setTool('measure');
  }

  /**
   * Escape: ends what is under way (a pick, a half-drawn shape, a note), else goes back to the
   * Select tool with nothing selected.
   */
  escape(): void {
    if (this.rangeDial) {
      this.closeRangeDial();
      return;
    }
    if (this.tool.preview || this.tool.name === 'pick') {
      if (this.tool.name === 'pick') {
        const cancelled = this.onPickCancel;
        this.onPickCancel = null;
        this.setTool('select');
        cancelled?.(true);
      } else {
        this.tool.escape(this.ctx());
        this.syncTool();
      }
    } else if (this.pendingNote) {
      this.pendingNote = null;
    } else {
      if (this.toolName !== 'select') this.setTool('select');
      if (this.selection.size) this.selection = EMPTY;
    }
  }

  /** The device's Back (Supernote app): closes the topmost open thing; false when nothing is. */
  back(): boolean {
    if (this.menu) this.menu = null;
    else if (this.rangeDial || this.tool.name === 'pick') this.escape();
    else if (this.panel) this.panel = null;
    else if (this.activeStudyId) this.closeStudy();
    else return false;
    return true;
  }

  private toolEvent(fn: () => void): void {
    fn();
    this.syncTool();
  }

  private syncTool(): void {
    const stops = this.tool instanceof JointTool && this.tool.mode === 'rope' ? this.tool.ropeStops : [];
    const drumReady = stops.length >= 2 && stops[stops.length - 1]!.radius > 0;
    if (drumReady !== this.ropeDrumReady) this.ropeDrumReady = drumReady;
    const loose = this.tool instanceof JointTool ? this.tool.looseHere : null;
    if (loose !== this.looseOffer) this.looseOffer = loose;
    const dragging = this.tool instanceof SelectTool && this.tool.dragging;
    if (dragging !== this.dragging) this.dragging = dragging;
    this.hidden = this.tool.hidden;
    this.readout = this.tool.readout;
    if (this.posePreview !== this.tool.posePreview) this.posePreview = this.tool.posePreview;
    if (this.underlayPreview !== this.tool.underlayPreview) this.underlayPreview = this.tool.underlayPreview;
    const p = this.tool.preview;
    if (this.tool.prompt) this.hint = this.tool.prompt;
    else if (this.toolName === 'arc')
      this.hint =
        p?.kind === 'arc' && p.stage === 2
          ? 'Move round to set the sweep · tap to finish · Esc cancels'
          : TOOL_HINTS.arc;
    else if (this.toolName === 'line')
      this.hint = p && !this.router.toolActive ? 'Tap the end point · Esc cancels' : TOOL_HINTS.line;
    else if (this.toolName === 'select' && this.multiSelect)
      this.hint = `Selecting more: tap items to add or remove them · ${this.selectArea === 'lasso' ? 'draw a loop' : 'drag a box'} to add`;
    else if (this.toolName === 'select' && this.selectArea === 'lasso')
      this.hint = 'Tap to select · drag a part to move it · draw a loop around items';
    else this.hint = TOOL_HINTS[this.toolName];
    this.quietCard = this.toolName === 'select' && !this.multiSelect && !this.tool.prompt;
    this.overlayTick++;
  }

  private world(p: PointerSample): WorldSample {
    const w = screenToWorld(this.view, p.x, p.y);
    return { ...p, wx: w.x, wy: w.y };
  }

  ctx(): ToolContext {
    return {
      doc: this.doc,
      index: this.index,
      view: this.view,
      snap: this.prefs.snap,
      selection: this.selection,
      inkWidthPx: this.prefs.inkWidthPx,
      inkColor: '#34312c',
      commit: (cmd, label) => this.execute(cmd, label),
      select: (ids, mode) => this.select(ids, mode),
      imagesHidden: !this.prefs.show.images,
      notesHidden: !this.prefs.show.measurements,
      requestNote: (at, bodyId) => (this.pendingNote = { at, bodyId }),
      ropeMade: (jointId) => this.offerRopeGuides(jointId),
      camMade: (jointId) => {
        const follower = freeFollower(this.doc, jointId);
        this.camOffer = follower ? { jointId, follower } : null;
      },
      requestCalibration: (req) => (this.pendingCalibration = req),
      pivotFor: (id) => this.pivotFor(id),
      setPivot: (id, p) => this.setPivot(id, p),
      mechanism: {
        isJointed: (id) => this.mechanism.isJointed(this.doc, id),
        begin: (id, at) => this.mechanism.begin(this.doc, id, at),
        move: (t) => this.mechanism.move(t),
        end: (commit) => this.mechanism.end(() => this.doc, commit),
      },
      showDetails: () => this.detailsRequest++,
    };
  }

  pivotFor(bodyId: string): Point {
    return this.pivots.get(bodyId) ?? partPivot(this.displayDoc, bodyId);
  }

  setPivot(bodyId: string, p: Point): void {
    this.pivots = new Map(this.pivots).set(bodyId, p);
  }

  // ---------- document changes ----------

  execute(cmd0: Command, label: string): boolean {
    // New ink, geometry and notes go on the active layer.
    const cmd = onLayer(cmd0, this.doc.layers?.length ? (this.activeLayer?.id ?? null) : null);
    try {
      const before = this.doc.studies;
      this.applyChange(this.history.execute(cmd, label));
      // Studies that went as a side effect (e.g. erasing the path a sweep follows) are named.
      if (label !== 'Delete study') {
        const gone = before.filter((st) => !this.doc.studies.some((x) => x.id === st.id));
        if (gone.length)
          this.notice = `Also removed ${gone.map((g) => `“${g.name}”`).join(', ')}, which depended on it (undo brings ${gone.length > 1 ? 'them' : 'it'} back).`;
      }
      return true;
    } catch (e) {
      this.notice = `Could not ${label.toLowerCase()}: ${describeError(e)}`;
      return false;
    }
  }

  undo(): void {
    this.ropeOffer = null;
    this.camOffer = null;
    if (this.router.toolActive) return;
    this.tool.escape(this.ctx());
    const c = this.history.undo();
    if (c) this.applyChange(c);
  }

  redo(): void {
    this.ropeOffer = null;
    this.camOffer = null;
    if (this.router.toolActive) return;
    this.tool.escape(this.ctx());
    const c = this.history.redo();
    if (c) this.applyChange(c);
  }

  private applyChange(c: Change): void {
    if (c.viewHint) this.view = applyViewHint(this.view, c.viewHint);
    if (this.view.metresPerCssPx !== c.doc.scale.nominalMetresPerCssPx) {
      this.view = { ...this.view, metresPerCssPx: c.doc.scale.nominalMetresPerCssPx };
    }
    this.doc = c.doc;
    this.index.sync(c.doc);
    if (this.selection.size) {
      const alive = new Set([...this.selection].filter((id) => this.exists(id)));
      if (alive.size !== this.selection.size) this.selection = alive;
    }
    if (c.viewHint) this.pivots = new Map();
    if (this.activeStudyId) void this.refreshStudy();
    void this.mechanism.refresh(c.doc);
    this.loadImages();
    this.syncHistoryFlags();
    this.scheduleSave();
  }

  private exists(id: string): boolean {
    const d = this.doc;
    return (
      !!this.index.entity(id) ||
      d.model.bodies.some((b) => b.id === id) ||
      d.measurements.some((m) => m.id === id) ||
      d.underlays.some((u) => u.id === id) ||
      !!d.annotations?.some((a) => a.id === id)
    );
  }

  private syncHistoryFlags(): void {
    this.canUndo = this.history.canUndo;
    this.canRedo = this.history.canRedo;
    this.undoLabel = this.history.undoLabel;
    this.redoLabel = this.history.redoLabel;
  }

  /**
   * Jointed parts with nothing drawn in them (left by erasing a part's last ink before that
   * removed the part): their joints can lock a mechanism unseen. The status bar offers this.
   */
  emptyJointedParts(): string[] {
    const joined = new Set(
      this.doc.model.joints.flatMap((j) => (j.purpose === 'mechanism' ? [j.bodyA, j.bodyB] : [])),
    );
    return partsLeftEmpty(this.doc).filter((id) => joined.has(id));
  }

  removeEmptyParts(): void {
    const empty = this.emptyJointedParts();
    if (!empty.length) return;
    const names = empty.map((id) => bodyById(this.doc, id)?.name ?? 'a part').join(', ');
    if (this.execute({ type: 'remove', ids: [...deletionClosure(this.doc, empty)] }, 'Remove empty parts'))
      this.notice = `Removed ${names} and ${empty.length > 1 ? 'their' : 'its'} joints. Undo brings them back.`;
  }

  /** Show another document. Everything half done in the last one is dropped with it. */
  private resetTo(doc: ProjectDocument): void {
    this.closeRangeDial();
    this.setTool(this.toolName === 'pick' ? 'select' : this.toolName);
    this.pendingCalibration = null;
    this.pendingImageCalibration = null;
    this.menu = null;
    this.activeLayerId = null;
    this.savedAt = doc.modifiedAt;
    this.dismissed = new Set();
    this.selectedSuggestion = null;
    this.history.reset(doc);
    this.doc = doc;
    this.index.sync(doc);
    void this.mechanism.refresh(doc);
    this.selection = EMPTY;
    this.pivots = new Map();
    this.closeStudy();
    this.view = {
      ...this.view,
      centerX: doc.view?.center.x ?? 0,
      centerY: doc.view?.center.y ?? 0,
      zoom: doc.view?.zoom ?? 1,
      metresPerCssPx: doc.scale.nominalMetresPerCssPx,
    };
    this.lastReadout = null;
    this.loadImages();
    this.syncHistoryFlags();
  }

  private docForSave(): ProjectDocument {
    return {
      ...this.doc,
      view: { center: { x: this.view.centerX, y: this.view.centerY }, zoom: this.view.zoom },
    };
  }

  private scheduleSave(): void {
    if (this.saveStatus !== 'unavailable') this.autosave.schedule(this.docForSave());
  }

  // ---------- selection ----------

  setMultiSelect(on: boolean): void {
    if (this.multiSelect === on) return;
    this.multiSelect = on;
    this.syncTool();
  }

  select(ids: string[], mode: 'replace' | 'add' | 'toggle'): void {
    if (mode === 'replace') this.selection = new Set(ids);
    else {
      const s = new Set(this.selection);
      for (const id of ids) {
        if (mode === 'toggle' && s.has(id)) s.delete(id);
        else s.add(id);
      }
      this.selection = s;
    }
  }

  deleteSelection(): void {
    if (!this.selection.size) return;
    const ids = deletionClosure(this.doc, this.selection);
    if (!ids.size) return;
    const n = this.selection.size;
    if (this.execute({ type: 'remove', ids: [...ids] }, n === 1 ? 'Delete item' : `Delete ${n} items`)) {
      this.selection = EMPTY;
    }
  }

  /** Joins two stacked parts on their shared shaft: welded (turn together) or pinned (turn freely). */
  joinShaft(a: string, b: string, at: { x: number; y: number }, kind: 'fixed' | 'revolute'): void {
    this.execute(
      joinShaftCommand(this.doc, a, b, at, kind),
      kind === 'fixed' ? 'Weld on shaft' : 'Pin on shaft',
    );
  }

  /** A line's length, or a circle's or arc's radius, inside a part (pins and gears follow). */
  resizeGeometry(id: string, size: { length?: number; radius?: number }): boolean {
    const c = resizeCommand(this.doc, id, size);
    return !!c && this.execute(c, size.length ? 'Line length' : 'Circle size');
  }

  setSegmentLength(id: string, metres: number): boolean {
    const p = this.doc.sketch.primitives.find((x) => x.id === id);
    if (p?.kind !== 'segment' || !(metres > 0)) return false;
    const L = Math.hypot(p.end.x - p.start.x, p.end.y - p.start.y);
    const ux = L > 0 ? (p.end.x - p.start.x) / L : 1;
    const uy = L > 0 ? (p.end.y - p.start.y) / L : 0;
    return this.execute(
      {
        type: 'replacePrimitive',
        value: { ...p, end: { x: p.start.x + ux * metres, y: p.start.y + uy * metres }, typedLength: metres },
      },
      'Set length',
    );
  }

  setRadius(id: string, metres: number): boolean {
    const p = this.doc.sketch.primitives.find((x) => x.id === id);
    if ((p?.kind !== 'circle' && p?.kind !== 'arc') || !(metres > 0)) return false;
    return this.execute({ type: 'replacePrimitive', value: { ...p, radius: metres } }, 'Set radius');
  }

  // ---------- parts ----------

  /** The one part selected alongside loose ink, which Make part adds that ink to. */
  partToExtend(): Body | null {
    const g = this.doc.model.groundBodyId;
    const parts = this.doc.model.bodies.filter((b) => b.id !== g && this.selection.has(b.id));
    return parts.length === 1 ? parts[0]! : null;
  }

  makePart(): void {
    const target = this.partToExtend();
    if (target) {
      const cmd = addToPartCommand(this.doc, target.id, this.selection);
      if (cmd && this.execute(cmd, `Add to ${target.name}`)) {
        this.partMade++;
        this.selection = new Set([target.id]);
        this.setMultiSelect(false);
        this.setTool('select');
        return;
      }
    }
    const r = makePartCommand(this.doc, this.selection);
    if (!r) {
      this.notice = 'Select loose ink or geometry first (items already in a part stay in their part).';
      return;
    }
    if (this.execute(r.command, 'Make part')) {
      this.partMade++;
      this.selection = new Set([r.bodyId]);
      this.setMultiSelect(false);
      this.setTool('select');
    }
  }

  /** Pin ↔ weld, open ↔ crossed belt, in place (one undo step). */
  switchJoint(jointId: string, to: JointMode): void {
    try {
      this.execute(switchJointCommand(this.doc, jointId, to), 'Change joint');
    } catch (e) {
      this.notice = describeError(e);
    }
  }

  /** The selected part, when exactly one part is selected. */
  selectedPart(): string | null {
    if (this.selection.size !== 1) return null;
    const [id] = this.selection;
    return id && id !== this.doc.model.groundBodyId && this.doc.model.bodies.some((b) => b.id === id)
      ? id
      : null;
  }

  /** Copy a part (no joints), a little down and right of it on screen, and select the copy. */
  duplicatePart(bodyId: string): void {
    const px = this.view.metresPerCssPx / this.view.zoom;
    const r = duplicatePartCommand(this.doc, bodyId, { x: 28 * px, y: -28 * px });
    if (r && this.execute(r.command, 'Duplicate part')) {
      this.selection = new Set([r.bodyId]);
      this.setTool('select');
    }
  }

  dissolvePart(bodyId: string): void {
    const cmd = dissolvePartCommand(this.doc, bodyId);
    if (cmd && this.execute(cmd, 'Ungroup part')) this.selection = EMPTY;
  }

  renameBody(bodyId: string, name: string): void {
    const b = bodyById(this.doc, bodyId);
    const n = name.trim().slice(0, 100);
    if (b && n && n !== b.name)
      this.execute({ type: 'replace', items: { bodies: [{ ...b, name: n }] } }, 'Rename part');
  }

  /**
   * A jointed part is moved through the mechanism: its point is dragged there in small steps and
   * every part follows, as one undo step. Says so when the joints stop it short.
   */
  private async moveThroughMechanism(
    bodyId: string,
    grab: Point,
    targets: Point[],
    label: string,
    what: string,
  ) {
    const miss = await this.mechanism.follow(() => this.doc, bodyId, grab, targets, label);
    if (miss === null)
      this.notice = `Could not move the mechanism: ${this.mechanism.summary()?.detail ?? 'it is not ready'}`;
    else if (miss > 2e-4)
      this.notice = `The joints only allow part of that ${what}: it stopped ${formatLength(miss, this.doc.units)} short.`;
  }

  /** Where a jointed part turns: its pin to the ground, else its first pin; null when it has none. */
  mechanismPivot(bodyId: string): Point | null {
    const pins = this.doc.model.joints.filter(
      (j) => j.kind === 'revolute' && j.purpose === 'mechanism' && (j.bodyA === bodyId || j.bodyB === bodyId),
    );
    const g = this.doc.model.groundBodyId;
    const j = pins.find((x) => x.bodyA === g || x.bodyB === g) ?? pins[0];
    if (!j || j.kind !== 'revolute') return null;
    const b = bodyById(this.doc, bodyId)!;
    const r = refPoint(b, j.bodyB === bodyId ? j.pointB : j.pointA);
    return r ? bodyPointToWorld(b.pose, r[0], r[1]) : null;
  }

  movePart(bodyId: string, dx: number, dy: number): void {
    const b = bodyById(this.doc, bodyId);
    if (!b || (!dx && !dy)) return;
    if (this.mechanism.isJointed(this.doc, bodyId)) {
      const n = 12;
      const targets = Array.from({ length: n }, (_, i) => ({
        x: b.pose.x + (dx * (i + 1)) / n,
        y: b.pose.y + (dy * (i + 1)) / n,
      }));
      void this.moveThroughMechanism(bodyId, { x: b.pose.x, y: b.pose.y }, targets, 'Move mechanism', 'move');
      return;
    }
    this.execute(
      {
        type: 'replace',
        items: { bodies: [{ ...b, pose: { ...b.pose, x: b.pose.x + dx, y: b.pose.y + dy } }] },
      },
      'Move part',
    );
  }

  rotatePart(bodyId: string, dTheta: number): void {
    const b = bodyById(this.doc, bodyId);
    if (!b || !dTheta) return;
    if (this.mechanism.isJointed(this.doc, bodyId)) {
      // Turn about its pin (else its pivot), dragging the part's farthest corner round in ≤3° steps.
      const c = this.mechanismPivot(bodyId) ?? this.pivotFor(bodyId);
      const box = partBox(this.doc, bodyId);
      const grab = [
        { x: box.minX, y: box.minY },
        { x: box.maxX, y: box.minY },
        { x: box.minX, y: box.maxY },
        { x: box.maxX, y: box.maxY },
      ].reduce((a, p) => (Math.hypot(p.x - c.x, p.y - c.y) > Math.hypot(a.x - c.x, a.y - c.y) ? p : a));
      const n = Math.max(2, Math.ceil(Math.abs(dTheta) / ((3 * Math.PI) / 180)));
      const targets = Array.from({ length: n }, (_, i) => {
        const t = (dTheta * (i + 1)) / n;
        const ex = grab.x - c.x;
        const ey = grab.y - c.y;
        return { x: c.x + Math.cos(t) * ex - Math.sin(t) * ey, y: c.y + Math.sin(t) * ex + Math.cos(t) * ey };
      });
      void this.moveThroughMechanism(bodyId, grab, targets, 'Rotate mechanism', 'turn');
      return;
    }
    const pose = rotatePoseAbout(b.pose, this.pivotFor(bodyId), dTheta);
    this.execute({ type: 'replace', items: { bodies: [{ ...b, pose }] } }, 'Rotate part');
  }

  pickPivot(bodyId: string): void {
    this.pick(['Tap the new rotation centre'], ([p]) => {
      if (p) this.setPivot(bodyId, p);
      this.setTool('select');
      this.selection = new Set([bodyId]);
    });
  }

  // ---------- measurements ----------

  updateMeasurement(m: Measurement): boolean {
    return this.execute({ type: 'replace', items: { measurements: [m] } }, 'Edit measurement');
  }

  reattach(m: Measurement): void {
    const mode: MeasureMode = m.kind === 'angle' ? (m.between.kind === 'lines' ? 'angle' : 'angle3') : m.kind;
    this.measureMode = mode;
    this.useTool(new MeasureTool(mode, m.id));
  }

  // ---------- studies ----------

  createSweep(spec: SweepSpec): boolean {
    try {
      const { command, studyId } = createSweepCommand(this.doc, spec);
      if (!this.execute(command, spec.kind === 'path' ? 'Add path sweep' : 'Add sweep')) return false;
      this.openStudy(studyId);
      return true;
    } catch (e) {
      this.notice = describeError(e);
      return false;
    }
  }

  openStudy(id: string): void {
    if (this.activeStudyId !== id) this.studyResult = null;
    this.activeStudyId = id;
    this.studyIndex = 0;
    this.panel = null;
    void this.refreshStudy(true);
  }

  /** The solver worker, started on first use (it loads the WASM solver). */
  private solverApi(): SolverApi {
    return (this.solver ??= startSolver());
  }

  /**
   * Evaluate the open study with the solver (branch continuity, limits, stops: ADR-003). Runs
   * after every document change while a study is open; only the newest evaluation is shown.
   */
  private async refreshStudy(announce = false): Promise<void> {
    const id = this.activeStudyId;
    if (!id || !this.doc.studies.some((s) => s.id === id)) {
      this.closeStudy();
      return;
    }
    const run = ++this.studyRun;
    this.studyBusy = true;
    let r: StudyResult;
    try {
      r = await evaluateStudyWithSolver(this.solverApi(), this.doc, id);
    } catch (e) {
      if (isSuperseded(e) || run !== this.studyRun) return;
      r = {
        studyId: id,
        bodyId: null,
        coordinate: 'displacement',
        params: [],
        coords: [],
        frames: [],
        codes: [],
        valid: [],
        probes: new Map(),
        minClearance: null,
        failures: [],
        message: `The solver could not run this study: ${describeError(e)}`,
      };
    }
    if (run !== this.studyRun || this.activeStudyId !== id) return;
    this.studyBusy = false;
    this.studyResult = r;
    this.studyIndex = Math.min(this.studyIndex, Math.max(0, r.params.length - 1));
    if (announce && r.message) this.notice = r.message;
  }

  closeStudy(): void {
    this.studyRun++;
    this.studyBusy = false;
    this.activeStudyId = null;
    this.studyResult = null;
    this.studyIndex = 0;
  }

  setStudyIndex(i: number): void {
    const n = this.studyResult?.params.length ?? 0;
    if (n) this.studyIndex = Math.max(0, Math.min(n - 1, Math.round(i)));
  }

  deleteStudy(id: string): void {
    const ids = deletionClosure(this.doc, [id]);
    if (this.execute({ type: 'remove', ids: [...ids] }, 'Delete study') && this.activeStudyId === id)
      this.closeStudy();
  }

  pickSweepCentre(
    bodyId: string,
    then: (p: Point) => void,
    cancelled: (back: boolean) => void,
    prompt = 'Tap the rotation centre for the sweep',
  ): void {
    this.pick(
      [prompt],
      ([p]) => {
        this.setTool('select');
        this.selection = new Set([bodyId]);
        if (p) then(p);
      },
      cancelled,
    );
  }

  /** What a tap at world point p hits (entity id), using the same tolerance as the menus. */
  private entityAt(p: Point): string | null {
    return hitTest(this.index, p, (12 * this.view.metresPerCssPx) / this.view.zoom);
  }

  /**
   * Pick the path for a sweep by tapping it: a stroke, or a line/arc/circle together with the
   * pieces joined to it end to end (ADR-013). A tap that cannot be a path says why.
   */
  pickSweepPath(
    bodyId: string,
    then: (ref: PathRef | null) => void,
    cancelled: (back: boolean) => void,
  ): void {
    this.pick(
      ['Tap the path to follow: a line, arc, circle or stroke on the ground'],
      ([p]) => {
        this.setTool('select');
        this.selection = new Set([bodyId]);
        const hit = p ? this.entityAt(p) : null;
        const ref = hit
          ? pathRefFor(this.doc, hit)
          : 'Nothing to follow there: tap a line, arc, circle or stroke.';
        if (typeof ref === 'string') {
          this.notice = ref;
          then(null);
        } else then(ref);
      },
      cancelled,
    );
  }

  /** "Sweep a part along this": the path is the tapped geometry; then tap the part to move. */
  sweepAlong(entityId: string, open: (bodyId: string, path: PathRef) => void): void {
    const ref = pathRefFor(this.doc, entityId);
    if (typeof ref === 'string') {
      this.notice = ref;
      return;
    }
    this.selection = new Set('strokeId' in ref ? [ref.strokeId] : ref.primitiveIds);
    this.pick(['Tap the part to move along the highlighted path'], ([p]) => {
      this.setTool('select');
      const hit = p ? this.entityAt(p) : null;
      const owner = hit ? this.index.owner(hit) : undefined;
      if (!owner) {
        this.notice = 'Tap a part (group ink into a part first with Make part).';
        return;
      }
      this.selection = new Set([owner]);
      open(owner, ref);
    });
  }

  // ---------- underlays ----------

  async importImage(file: File): Promise<void> {
    const type = file.type as 'image/png' | 'image/jpeg' | 'image/webp';
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(type)) {
      this.notice = 'Use a PNG, JPEG or WebP image.';
      return;
    }
    try {
      const img = await loadImage(file);
      const u = newUnderlay(this.view, ulid(), type, img.naturalWidth, img.naturalHeight, file.name);
      const blobId = (u.source as { blobId: string }).blobId;
      if (this.saveStatus !== 'unavailable') await this.store.putBlob(blobId, file);
      this.images = new Map(this.images).set(blobId, img);
      if (this.execute({ type: 'add', underlays: [u] }, 'Add image')) this.selection = new Set([u.id]);
    } catch (e) {
      this.notice = `Could not add the image: ${describeError(e)}`;
    }
  }

  /** Files dropped on the app: a picture is added, a project file opens; anything else says so. */
  async addDropped(files: readonly File[]): Promise<void> {
    if (await this.addImages(files)) return;
    const project = files.find((f) => /\.json$/i.test(f.name) || f.type === 'application/json');
    if (project) await this.importProject(project);
    else this.notice = 'Drop a picture (PNG, JPEG or WebP) or a project file (.mechsketch.json) here.';
  }

  /** Images from the clipboard, a drop, or a share: the first image is added like Add image. */
  async addImages(items: Iterable<Blob>): Promise<boolean> {
    for (const b of items) {
      if (!['image/png', 'image/jpeg', 'image/webp'].includes(b.type)) continue;
      const file =
        b instanceof File ? b : new File([b], `Pasted image.${b.type.split('/')[1]}`, { type: b.type });
      await this.importImage(file);
      return true;
    }
    return false;
  }

  /** The Paste image button (phones and tablets have no Ctrl+V): reads an image from the clipboard. */
  async pasteImage(): Promise<void> {
    const clip = (navigator as Navigator & { clipboard?: { read?: () => Promise<ClipboardItem[]> } })
      .clipboard;
    if (!clip?.read) {
      this.notice =
        'This browser cannot read pictures from the clipboard here. Use Add image, or Ctrl/⌘+V with a keyboard.';
      return;
    }
    try {
      const blobs: Blob[] = [];
      for (const item of await clip.read()) {
        const type = item.types.find((t) => ['image/png', 'image/jpeg', 'image/webp'].includes(t));
        if (type) blobs.push(await item.getType(type));
      }
      if (!(await this.addImages(blobs)))
        this.notice = 'There is no picture on the clipboard (PNG, JPEG or WebP).';
    } catch (e) {
      this.notice = `Could not read the clipboard: ${describeError(e)}`;
    }
  }

  updateUnderlay(u: Underlay, label = 'Edit image'): boolean {
    return this.execute({ type: 'replace', items: { underlays: [u] } }, label);
  }

  calibrateImage(underlayId: string): void {
    this.pick(['Tap the first point of a known length on the image', 'Tap the second point'], ([a, b]) => {
      this.setTool('select');
      const u = this.doc.underlays.find((x) => x.id === underlayId);
      if (!u || !a || !b) return;
      if (!pointInUnderlay(u, a) || !pointInUnderlay(u, b)) {
        this.notice = 'Both points must be on the image.';
        return;
      }
      this.pendingImageCalibration = {
        underlayId,
        a,
        b,
        currentLength: Math.hypot(b.x - a.x, b.y - a.y),
      };
    });
  }

  applyImageCalibration(realLength: number): boolean {
    const r = this.pendingImageCalibration;
    if (!r) return false;
    const cmd = calibrateUnderlayCommand(this.doc, r.underlayId, r.a, r.b, realLength);
    if (!cmd || !this.execute(cmd, 'Calibrate image')) return false;
    this.pendingImageCalibration = null;
    this.selection = new Set([r.underlayId]);
    return true;
  }

  private loadImages(): void {
    if (this.saveStatus === 'unavailable') return;
    for (const u of this.doc.underlays) {
      if (u.source.kind !== 'blob') continue;
      const id = u.source.blobId;
      if (this.images.has(id) || this.loadingImages.has(id) || this.unreadImages.has(id)) continue;
      this.loadingImages.add(id);
      void this.store
        .getBlob(id)
        .then(async (b) => {
          if (!b) throw new Error('it is not stored on this device');
          const img = await loadImage(b);
          this.images = new Map(this.images).set(id, img);
        })
        .catch((e: unknown) => {
          this.unreadImages.add(id);
          this.notice ??= `The image ${u.name ? `“${u.name}” ` : ''}cannot be shown: ${describeError(e)}.`;
        })
        .finally(() => this.loadingImages.delete(id));
    }
  }

  // ---------- exports (ADR-011) and project files (ADR-007) ----------

  private exportInfo() {
    return { appVersion: build.version, commit: build.commit, exportedAt: new Date().toISOString() };
  }

  /** An export's shapes: the displayed drawing, with the open study's traces and positions if asked. */
  private exportShapes(o: StudyShapeOptions): Shape[] {
    return exportShapes(this.displayDoc, this.studyResult, o);
  }

  /**
   * What an export shows: the shapes as far as they are on screen now, with a small margin (empty
   * canvas around them is left out); the whole view when nothing is drawn there.
   */
  private exportBox(shapes: readonly Shape[]) {
    const a = screenToWorld(this.view, 0, 0);
    const b = screenToWorld(this.view, this.view.width, this.view.height);
    const v = {
      minX: Math.min(a.x, b.x),
      minY: Math.min(a.y, b.y),
      maxX: Math.max(a.x, b.x),
      maxY: Math.max(a.y, b.y),
    };
    const d = shapesBox(shapes);
    const m = 0.05 * Math.max(d.maxX - d.minX, d.maxY - d.minY, 0.002);
    const box = {
      minX: Math.max(v.minX, d.minX - m),
      minY: Math.max(v.minY, d.minY - m),
      maxX: Math.min(v.maxX, d.maxX + m),
      maxY: Math.min(v.maxY, d.maxY + m),
    };
    return box.minX < box.maxX && box.minY < box.maxY ? box : v;
  }

  /** A study is open with results: its traces and positions can be exported. */
  get canExportStudy(): boolean {
    return !!this.studyResult && !this.studyResult.message;
  }

  /** What the snapshot shows besides the drawing: the open study, its step, and what is overlaid. */
  private snapshotSubtitle(o: StudyShapeOptions): string | undefined {
    const r = this.studyResult;
    const st = r && this.doc.studies.find((s) => s.id === r.studyId);
    if (!r || !st || r.message) return undefined;
    const extra = [
      o.traces ? 'red: point paths' : '',
      o.positions ? `grey: moving parts at ${o.positions} steps` : '',
    ].filter(Boolean);
    return [`${st.name}, step ${this.studyIndex + 1} of ${r.params.length}`, ...extra].join(' · ');
  }

  /** SVG of the current view, as displayed (study and drag poses included). */
  exportSvg(o: StudyShapeOptions = { traces: false, positions: 0 }): void {
    const shapes = this.exportShapes(o);
    const svg = drawingSvg(this.displayDoc, this.exportInfo(), { box: this.exportBox(shapes), shapes });
    this.saveOut(fileName(this.doc.title, 'svg'), svg, 'image/svg+xml');
  }

  /** PDF snapshot of the current view with the measurement table. */
  exportPdf(o: StudyShapeOptions = { traces: false, positions: 0 }): void {
    const shapes = this.exportShapes(o);
    const pdf = snapshotPdf(this.displayDoc, this.exportInfo(), {
      box: this.exportBox(shapes),
      subtitle: this.snapshotSubtitle(o),
      shapes,
    });
    this.saveOut(fileName(this.doc.title, 'pdf'), pdf as Uint8Array<ArrayBuffer>, 'application/pdf');
  }

  /**
   * Hands an exported file over: a download in a browser; in the Supernote app (which has no
   * downloads) a file in the folder Supernote Cloud syncs, with a notice saying where. There it
   * replaces only a file of the same `owner` (this sketch), never another sketch's.
   */
  saveOut(
    name: string,
    content: string | Uint8Array<ArrayBuffer>,
    type: string,
    owner: string = this.doc.id,
  ): void {
    const files = nativeFiles();
    if (!files) {
      download(name, content, type);
      return;
    }
    const r = saveNative(files, name, content, owner);
    this.notice = r.ok ? `Saved ${r.name ?? name} in ${r.path}.` : r.message;
  }

  /** The sketch as one `*.mechsketch.json` file, images embedded. */
  async exportProject(): Promise<void> {
    await this.flush();
    const images = new Map<string, string>();
    for (const u of this.doc.underlays) {
      if (u.source.kind !== 'blob') continue;
      const blob = this.saveStatus === 'unavailable' ? null : await this.store.getBlob(u.source.blobId);
      if (blob) images.set(u.source.blobId, await toBase64(blob));
    }
    const { text, missing } = projectFileText(this.doc, images, this.exportInfo());
    this.saveOut(fileName(this.doc.title, 'mechsketch.json'), text, 'application/json');
    if (missing.length)
      this.notice = `Saved without ${missing.length === 1 ? 'the image' : 'the images'} ${missing.join(', ')}: ${missing.length === 1 ? 'its' : 'their'} picture could not be read.`;
  }

  /** Open a project file as a sketch of its own (a copy when that sketch is already here). */
  async importProject(file: File): Promise<boolean> {
    let text: string;
    try {
      text = await file.text();
    } catch (e) {
      this.notice = `Could not read ${file.name}: ${describeError(e)}`;
      return false;
    }
    return this.importProjectText(text);
  }

  /**
   * Open a project file's text (the Supernote app reads it from the device's folders). `fresh`:
   * always a new sketch under the file's own title (samples).
   */
  async importProjectText(text: string, opts: { fresh?: boolean } = {}): Promise<boolean> {
    const r = readProjectFile(text);
    if (!r.ok) {
      this.notice = r.message;
      return false;
    }
    if (!(await this.leave())) return false;
    let doc = r.doc;
    if (opts.fresh) doc = { ...doc, id: ulid() };
    else if ((await this.listDocuments()).some((d) => d.id === doc.id))
      doc = { ...doc, id: ulid(), title: copyTitle(doc.title) };
    const images = new Map(this.images);
    const underlays = [];
    const unread: string[] = [];
    for (const u of doc.underlays) {
      if (u.source.kind !== 'embedded') {
        underlays.push(u);
        continue;
      }
      const blobId = ulid();
      try {
        const blob = new Blob([fromBase64(u.source.data)], { type: u.source.mediaType });
        images.set(blobId, await loadImage(blob));
        if (this.saveStatus !== 'unavailable') await this.store.putBlob(blobId, blob);
      } catch (e) {
        images.delete(blobId);
        unread.push(`${u.name ?? 'an image'} (${describeError(e)})`);
        continue;
      }
      underlays.push({ ...u, source: { kind: 'blob' as const, blobId, mediaType: u.source.mediaType } });
    }
    this.images = images;
    this.resetTo({ ...doc, underlays });
    this.scheduleSave();
    const notes = [
      ...(unread.length ? [`Opened without ${unread.join(', ')}.`] : []),
      ...(r.repaired?.length ? [repairedNotice(r.repaired)] : []),
    ];
    if (notes.length) this.notice = notes.join(' ');
    // Saved at once, so it is in the sketch list straight away.
    await this.flush();
    // A file from elsewhere may have been drawn anywhere on its sheet: show all of it.
    this.fit();
    return true;
  }

  /** Sketches that could not be opened, kept as they were (plan §12): newest first. */
  async keptCopies(): Promise<KeptCopy[]> {
    const rows = await this.store.quarantined();
    return rows
      .map((r) => {
        const raw = r.raw as { title?: unknown; schemaVersion?: unknown } | null;
        return {
          seq: r.seq!,
          title: typeof raw?.title === 'string' && raw.title.trim() ? raw.title : 'Untitled sketch',
          reason: r.reason,
          at: r.at,
          newer: typeof raw?.schemaVersion === 'number' && raw.schemaVersion > SCHEMA_VERSION,
        };
      })
      .reverse();
  }

  /** A kept copy, exactly as it was stored, as a file (open it in a newer app, or send it on). */
  async saveKeptCopy(seq: number): Promise<void> {
    const row = (await this.store.quarantined()).find((r) => r.seq === seq);
    if (!row) return;
    const title = (row.raw as { title?: unknown } | null)?.title;
    const name = fileName(
      `${typeof title === 'string' && title.trim() ? title : 'Untitled sketch'} (kept copy)`,
      'mechsketch.json',
    );
    this.saveOut(name, `${JSON.stringify(row.raw, null, 2)}\n`, 'application/json', `kept ${seq}`);
  }

  async discardKeptCopy(seq: number): Promise<void> {
    await this.store.discardQuarantined(seq);
  }

  /** A sample project (M8): a new sketch of its own, its motion open and ready to step. */
  async openSample(s: Sample): Promise<boolean> {
    let text: string;
    try {
      const res = await fetch(sampleUrl(s));
      if (!res.ok) throw new Error(String(res.status));
      text = await res.text();
    } catch {
      this.notice = `The sample ${s.title} could not be loaded. It is saved for offline use after the app's first full load.`;
      return false;
    }
    if (!(await this.importProjectText(text, { fresh: true }))) return false;
    const first = this.doc.studies.find((x) => x.kind === 'motion') ?? this.doc.studies[0];
    if (first) {
      this.openStudy(first.id);
      // The motion panel covers part of the drawing: fit beside it where there is room (a wide
      // screen; the panel is 420 px at the left), else above it (most of a phone's height).
      const { width: w, height: h } = this.view;
      if (w < 720) this.fit({ bottom: h * 0.62 });
      else if (w - 440 >= h * 0.8) this.fit({ left: 440 });
      else this.fit({ bottom: h * 0.45 });
    }
    return true;
  }

  // ---------- calibration ----------

  applyCalibration(realLength: number): boolean {
    const req = this.pendingCalibration;
    if (!req) return false;
    const cal: Command = {
      type: 'calibrate',
      referenceId: req.referenceId,
      realLength,
      appliedAt: new Date().toISOString(),
    };
    // Pin a dimension on the reference (unless it has one), added before calibrating so the
    // calibration scales it with everything else. Editing it later rescales the sheet.
    const commands: Command[] = [];
    let probe = this.doc;
    if (req.newSegment) {
      const add: Command = { type: 'add', primitives: [req.newSegment] };
      commands.push(add);
      probe = applyCommand(probe, add).doc;
    }
    if (!dimensionOnReference(probe, req.referenceId)) {
      const dim = scaleDimensionFor(probe, req.referenceId);
      if (dim) commands.push({ type: 'add', measurements: [dim] });
    }
    commands.push(cal);
    const cmd: Command = commands.length === 1 ? cal : { type: 'batch', commands };
    const ok = this.execute(cmd, 'Set scale');
    if (ok) {
      this.pendingCalibration = null;
      this.setTool('select');
      this.select([req.referenceId], 'replace');
    }
    return ok;
  }

  /** Open the context menu for what is under canvas point (sx, sy). Selects what it targets. */
  openMenu(sx: number, sy: number): void {
    const w = screenToWorld(this.view, sx, sy);
    const px = this.view.metresPerCssPx / this.view.zoom;
    const snap = snapPoint(
      w,
      this.index,
      { ...this.prefs.snap, enabled: true, endpoints: true, midpoints: true },
      px,
    );
    const at = snap.target?.point ?? w;
    const hit = hitTest(this.index, w, 10 * px);
    const owner = hit ? this.index.owner(hit) : undefined;
    let target: MenuTarget = { kind: 'canvas' };
    if (owner) {
      target = { kind: 'part', id: owner };
      if (!this.selection.has(owner)) this.select([owner], 'replace');
    } else if (hit) {
      const p = this.doc.sketch.primitives.find((x) => x.id === hit);
      target = { kind: 'entity', id: hit, line: p?.kind === 'segment' || !p };
      if (!this.selection.has(hit)) this.select([hit], 'replace');
    }
    this.menu = { x: sx, y: sy, at, target };
  }

  /** Start "Set scale" with an existing line or stroke as the reference. */
  calibrateFrom(id: string): void {
    const ref = calibrationReference(this.doc, id);
    if (!ref) {
      this.notice = 'Use a straight line or a stroke as the scale reference.';
      return;
    }
    this.pendingCalibration = { referenceId: id, currentLength: ref.length };
  }

  /** Set the scale dimension's real length: recalibrates the whole sheet. */
  setScaleDimension(realLength: number): boolean {
    const ref = this.doc.scale.calibration?.referenceIds[0];
    if (!ref) return false;
    return this.execute(
      { type: 'calibrate', referenceId: ref, realLength, appliedAt: new Date().toISOString() },
      'Rescale sheet',
    );
  }

  /** Make world point `p` the origin (0, 0); content moves, the screen does not. */
  setOriginAt(p: Point): void {
    const cmd = setOriginCommand(this.doc, p);
    if (cmd && this.execute(cmd, 'Set origin')) this.hint = 'Origin set: positions now read from here';
  }

  pickOrigin(): void {
    this.pick(['Tap the new origin (snaps to ends and centres)'], ([p]) => {
      this.setTool('select');
      if (p) this.setOriginAt(p);
    });
  }

  cancelCalibration(): void {
    this.pendingCalibration = null;
    this.pendingImageCalibration = null;
  }

  // ---------- document-level ----------

  rename(title: string): void {
    const t = title.trim().slice(0, 200) || 'Untitled sketch';
    if (t !== this.doc.title) this.execute({ type: 'replaceParts', parts: { title: t } }, 'Rename');
  }

  setUnits(units: UnitSettings): void {
    this.execute({ type: 'replaceParts', parts: { units } }, 'Change units');
  }

  /**
   * Save the open sketch before another takes its place. False, with the reason, when it could not
   * be saved: it stays open rather than being lost.
   */
  private async leave(): Promise<boolean> {
    this.notice = null; // it was about the last one
    this.router.interrupt();
    if (this.saveStatus === 'unavailable' || (await this.flush())) return true;
    this.notice = `“${this.doc.title}” is not saved yet (${this.saveError ?? 'storage did not answer'}), so it stays open. Export it as a project file, or free some space and try again.`;
    return false;
  }

  /** Show a sketch read from storage, and say what had to be done to read it. */
  private show(r: LoadResult): void {
    this.resetTo(r.doc);
    if (r.recovered) this.notice = recoveredNotice(r.recovered);
    else if (r.repaired?.length) this.notice = repairedNotice(r.repaired);
    if (r.recovered || r.repaired?.length) this.scheduleSave();
  }

  /** Run a change to stored sketches; a failure is said, not thrown. */
  private async stored(what: string, run: () => Promise<void>): Promise<boolean> {
    if (this.saveStatus === 'unavailable') return false;
    try {
      await run();
      return true;
    } catch (e) {
      this.notice = `Could not ${what}: ${describeError(e)}`;
      return false;
    }
  }

  async newDocument(opts: NewDocumentOptions): Promise<boolean> {
    if (!(await this.leave())) return false;
    this.resetTo(createDocument(opts));
    this.setView({ ...this.view, centerX: 0, centerY: 0, zoom: 1 });
    this.setTool('pen');
    return true;
  }

  async openDocument(id: string): Promise<boolean> {
    if (!(await this.leave())) return false;
    let found = true;
    const read = await this.stored('open the sketch', async () => {
      const r = await this.store.load(id);
      if (!r) {
        found = false;
        this.notice = 'That sketch is no longer here (deleted in another window?).';
        return;
      }
      this.show(r);
      this.scheduleSave();
    });
    return read && found;
  }

  /**
   * Move a sketch to Recently deleted (restorable for TRASH_DAYS). Deleting the open sketch opens
   * the most recent other one, or a new sketch.
   */
  async deleteDocument(id: string): Promise<void> {
    const saved = id !== this.doc.id || (await this.flush());
    // (That save can turn the open sketch into a copy, when another window changed it too.)
    const current = id === this.doc.id;
    await this.stored('delete the sketch', async () => {
      const title = (await this.store.list()).find((d) => d.id === id)?.title ?? 'The sketch';
      // Before it goes: a retry of a failed save must not put it back.
      if (current) this.autosave.discard();
      try {
        await this.store.trash(id);
      } catch (e) {
        if (current) this.scheduleSave();
        throw e;
      }
      if (current) {
        const next = (await this.store.list())[0];
        const r = next ? await this.store.load(next.id) : null;
        if (r) this.show(r);
        else this.resetTo(createDocument({ units: this.doc.units }));
        this.scheduleSave();
      }
      this.notice = `“${title}” moved to Recently deleted, at the end of the sketch list, for ${TRASH_DAYS} days${saved ? '' : ' (without the last changes, which could not be saved)'}.`;
    });
  }

  /**
   * Rename a sketch from the library. The open one is renamed as an undoable edit; another is
   * renamed in storage (there is no open history for it to join).
   */
  async renameDocument(id: string, title: string): Promise<void> {
    if (id === this.doc.id) {
      this.rename(title);
      await this.flush();
      return;
    }
    const t = title.trim().slice(0, 200) || 'Untitled sketch';
    await this.stored('rename the sketch', async () => {
      if (!(await this.store.retitle(id, t))) this.notice = 'That sketch is gone, so it was not renamed.';
    });
  }

  async restoreDocument(id: string): Promise<void> {
    await this.stored('restore the sketch', () => this.store.restore(id));
  }

  async purgeDocument(id: string): Promise<void> {
    await this.stored('delete the sketch', () => this.store.purge(id));
  }

  async listTrash(): Promise<TrashSummary[]> {
    if (this.saveStatus === 'unavailable') return [];
    try {
      return await this.store.listTrash();
    } catch {
      return [];
    }
  }

  /** A small picture of a stored sketch for the library (null when empty or unreadable). */
  async thumbnail(id: string): Promise<Thumbnail | null> {
    if (id === this.doc.id) return sketchThumbnail(this.doc);
    if (this.saveStatus === 'unavailable') return null;
    try {
      const d = await this.store.peek(id);
      return d ? sketchThumbnail(d) : null;
    } catch {
      return null;
    }
  }

  async listDocuments(): Promise<DocSummary[]> {
    if (this.saveStatus === 'unavailable') return [];
    try {
      return await this.store.list();
    } catch {
      return [];
    }
  }

  savePrefs(): void {
    this.router.fingerMode = this.prefs.fingerMode;
    if (this.saveStatus !== 'unavailable')
      void this.store.setPrefs($state.snapshot(this.prefs)).catch(() => {});
  }
}

function describeError(e: unknown): string {
  if (e instanceof Error) {
    if (e.name === 'QuotaExceededError') return 'storage is full';
    return e.message;
  }
  return String(e ?? 'unknown error');
}

function loadImage(blob: Blob): Promise<HTMLImageElement> {
  const src = URL.createObjectURL(blob);
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('the image could not be decoded'));
    img.src = src;
  }).finally(() => URL.revokeObjectURL(src));
}

function toBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ''));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

function fromBase64(data: string): Uint8Array<ArrayBuffer> {
  let bin: string;
  try {
    bin = atob(data);
  } catch {
    throw new Error('its picture data is damaged');
  }
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
