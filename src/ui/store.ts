// App state: the project, undo history, selection and file info.

import { create } from 'zustand';
import {
  JOINT_TYPES,
  jointSides,
  PROJECT_FORMAT,
  PROJECT_VERSION,
  partGeometry,
  solve,
  StockLibrary,
  JOINT_NAMES,
  followAnchors,
  repairJointEnds,
  ancestors,
  assemblyOf,
  copyItems,
  deleteItems,
  expandItems,
  fitDoor,
  groupItems,
  hingedEdgeLength,
  hingeParams,
  withHingedDoors,
  isAssembly,
  itemsBox,
  moveParts,
  pasteClip,
  pickItem,
  quarterTurn,
  turnCenter,
  turnParts,
  ungroup,
  visiblePlacements,
  boxCenter,
  type Axis,
  type Clip,
  type Mat3,
  type Joint,
  type JointDraft,
  type Part,
  type Project,
  type SolvedProject,
  type Vec3,
} from '../core/index.js';
import { roundTo } from '../core/units.js';

export function emptyProject(): Project {
  return { format: PROJECT_FORMAT, version: PROJECT_VERSION, name: 'Untitled', settings: {}, stock: [], parts: [], joints: [] };
}

const HISTORY_LIMIT = 200;
const AUTOSAVE_KEY = 'woodcad:autosave';

interface State {
  project: Project;
  past: Project[];
  future: Project[];
  /** Selected items: part ids and assembly ids. */
  selection: string[];
  /** The assembly you have gone into (double-click) to work on its parts, or null. */
  focus: string | null;
  /** What ⌘C copied. */
  clipboard: { clip: Clip; pastes: number } | null;
  /** How far each hinge is shown open in 3D, degrees (not saved). */
  swing: Record<string, number>;
  selectedJoint: string | null;
  fileName: string | null;
  dirty: boolean;
  /** Bumped to ask the 3D view to fit the whole project. */
  viewVersion: number;
  showCutList: boolean;
  /** The print preview is open. */
  showPrint: boolean;
  /** Snap to other parts, the floor and a 1/16" grid while moving and resizing. */
  snapping: boolean;
  /** See-through parts, to look at joinery inside other parts. */
  xray: boolean;
  toolMode: ToolMode;
  /** Live, uncommitted change while dragging a resize handle. */
  preview: PartPreview | null;
  /** Parts (ids) the current drag is snapped against, for highlighting. */
  snapHits: string[];
  /** A short message shown after an action, e.g. "Replaced Rabbet with Butt (corner)". */
  notice: string | null;
  /** What the right-hand column shows. */
  rightTab: 'inspector' | 'assistant';
  /** The assistant is working on the project: hand edits wait until it's done (the camera still moves). */
  locked: boolean;

  commit(change: (draft: Project) => void): void;
  /** Replace the project's contents as one undo step (e.g. the assistant's edits). */
  applyProject(project: Project): void;
  setRightTab(tab: 'inspector' | 'assistant'): void;
  setLocked(locked: boolean): void;
  replaceProject(project: Project, fileName: string | null): void;
  /**
   * A change from Claude through the MCP server's live link. Applied even while hand edits are paused; with merge,
   * it joins the previous step, so a burst of edits is one undo step.
   */
  applyRemote(project: Project, merge: boolean): void;
  /** Undo asked for through the live link (works while hand edits are paused). */
  undoRemote(): void;
  undo(): void;
  redo(): void;
  markSaved(fileName: string): void;

  select(ids: string[]): void;
  toggleSelect(id: string): void;
  /** Click on a part in the 3D view: picks the part or its assembly, depending on where you are. */
  clickPart(partId: string, additive: boolean): void;
  /** Double-click: go into the clicked part's assembly. */
  enterAt(partId: string): void;
  /** Come back out of the assembly you went into. */
  exitFocus(): void;
  selectJoint(id: string | null): void;
  fitView(): void;
  toggleCutList(): void;
  setShowPrint(show: boolean): void;
  toggleSnapping(): void;
  toggleXray(): void;
  setToolMode(mode: ToolMode): void;
  setPreview(preview: PartPreview | null): void;
  setSnapHits(ids: string[]): void;

  addPart(stockId: string): void;
  updatePart(id: string, patch: Partial<Part>): void;
  deleteSelection(): void;
  duplicateSelection(): void;
  copySelection(): void;
  paste(): void;
  rotateSelection(axis: Axis, direction?: 1 | -1): void;
  /** Move everything selected by `delta`. */
  moveSelection(delta: Vec3): void;
  /** Turn everything selected rigidly about `center`. */
  turnSelection(turn: Mat3, center: Vec3): void;
  groupSelection(name?: string): void;
  ungroupSelection(): void;
  /** Hide parts and/or assemblies from the 3D view, or show them again (one undo step). */
  setHidden(ids: string[], hidden: boolean): void;
  renameAssembly(id: string, name: string): void;

  addJoint(draft: JointDraft): string;
  /** Add several joints as one undo step. */
  addJoints(drafts: JointDraft[]): void;
  /** Size and place a hinged door from its opening. */
  fitDoorToOpening(jointId: string): string | null;
  setSwing(jointId: string, angle: number): void;
  updateJoint(id: string, patch: Record<string, unknown>): void;
  deleteJoint(id: string): void;
}

export type ToolMode = 'move' | 'rotate';

export interface PartPreview {
  id: string;
  length?: number;
  width?: number;
  position?: Vec3;
}

const SNAP_KEY = 'woodcad:snapping';

/**
 * After parts were edited: put joints back on the right end if a part was flipped, then let the ends of
 * parts joined to them follow (so aprons stretch when a leg moves).
 */
function afterPartEdit(before: Project, after: Project, ids: string[]): void {
  repairJointEnds(after, ids);
  followAnchors(before, after, ids);
}

function nextId(prefix: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  for (let n = 1; ; n++) if (!used.has(`${prefix}${n}`)) return `${prefix}${n}`;
}

const tidy = (x: number) => roundTo(x, 1 / 64) + 0;

function library(project: Project) {
  return new StockLibrary(project.stock);
}

function geometryOf(project: Project, part: Part) {
  const stock = library(project).get(part.stock);
  return stock ? partGeometry(part, stock) : undefined;
}

/** Remove keys whose value is undefined (so "cleared" fields fall back to defaults). */
function applyPatch<T extends object>(target: T, patch: Record<string, unknown>): void {
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined || v === '') delete (target as Record<string, unknown>)[k];
    else (target as Record<string, unknown>)[k] = v;
  }
}

function loadAutosave(): { project: Project; fileName: string | null } | null {
  try {
    const raw = localStorage.getItem(AUTOSAVE_KEY);
    if (!raw) return null;
    const saved = JSON.parse(raw) as { project: Project; fileName: string | null };
    if (saved.project?.format !== PROJECT_FORMAT) return null;
    return saved;
  } catch {
    return null;
  }
}

const restored = typeof localStorage !== 'undefined' ? loadAutosave() : null;

export const useStore = create<State>()((set, get) => ({
  project: restored?.project ?? emptyProject(),
  past: [],
  future: [],
  selection: [],
  focus: null,
  clipboard: null,
  swing: {},
  selectedJoint: null,
  fileName: restored?.fileName ?? null,
  dirty: false,
  viewVersion: 0,
  showCutList: true,
  showPrint: false,
  snapping: typeof localStorage === 'undefined' || localStorage.getItem(SNAP_KEY) !== 'off',
  toolMode: 'move',
  xray: false,
  preview: null,
  snapHits: [],
  notice: null,
  rightTab: 'inspector',
  locked: false,

  commit(change) {
    const { project, past, locked } = get();
    if (locked) return; // the assistant is working on it
    const draft = structuredClone(project);
    change(draft);
    set({ project: draft, past: [...past, project].slice(-HISTORY_LIMIT), future: [], dirty: true });
  },

  applyProject(project) {
    const wasEmpty = get().project.parts.length === 0;
    get().commit((d) => {
      for (const key of Object.keys(d)) delete (d as unknown as Record<string, unknown>)[key];
      Object.assign(d, structuredClone(project));
    });
    get().select(get().selection);
    if (wasEmpty) set({ viewVersion: get().viewVersion + 1 });
  },

  setRightTab(tab) {
    set({ rightTab: tab });
  },

  setLocked(locked) {
    set({ locked, preview: null, snapHits: [] });
  },

  replaceProject(project, fileName) {
    if (get().locked) return;
    set({
      project,
      past: [],
      future: [],
      selection: [],
      focus: null,
      swing: {},
      selectedJoint: null,
      fileName,
      dirty: false,
      viewVersion: get().viewVersion + 1,
    });
  },

  applyRemote(project, merge) {
    const { project: current, past } = get();
    const wasEmpty = current.parts.length === 0;
    set({ project, past: merge && past.length ? past : [...past, current].slice(-HISTORY_LIMIT), future: [], dirty: true });
    get().select(get().selection);
    if (wasEmpty) set({ viewVersion: get().viewVersion + 1 });
  },

  undoRemote() {
    const locked = get().locked;
    set({ locked: false });
    get().undo();
    set({ locked });
  },

  undo() {
    const { past, project, future, locked } = get();
    if (locked) return;
    const prev = past.at(-1);
    if (!prev) return;
    set({ project: prev, past: past.slice(0, -1), future: [project, ...future], dirty: true });
    get().select(get().selection); // drop selections of parts that no longer exist
  },

  redo() {
    const { past, project, future, locked } = get();
    if (locked) return;
    const next = future[0];
    if (!next) return;
    set({ project: next, past: [...past, project], future: future.slice(1), dirty: true });
    get().select(get().selection);
  },

  markSaved(fileName) {
    set({ fileName, dirty: false });
  },

  select(ids) {
    const { project, selectedJoint, focus } = get();
    const exists = new Set([...project.parts.map((p) => p.id), ...(project.assemblies ?? []).map((a) => a.id)]);
    const jointExists = project.joints.some((j) => j.id === selectedJoint);
    set({
      selection: ids.filter((id) => exists.has(id)),
      selectedJoint: jointExists && ids.length === 0 ? selectedJoint : null,
      focus: focus && isAssembly(project, focus) ? focus : null,
      notice: null,
    });
  },

  clickPart(partId, additive) {
    const { project, focus } = get();
    // Clicking outside the assembly you went into takes you back out.
    const inside = focus && ancestors(project, partId).includes(focus);
    const nextFocus = inside ? focus : null;
    const item = pickItem(project, partId, nextFocus);
    set({ focus: nextFocus });
    if (additive) get().toggleSelect(item);
    else get().select([item]);
  },

  enterAt(partId) {
    const { project, focus } = get();
    const item = pickItem(project, partId, focus);
    if (!isAssembly(project, item)) return;
    set({ focus: item });
    get().select([pickItem(project, partId, item)]);
  },

  exitFocus() {
    const { project, focus } = get();
    if (!focus) {
      get().select([]);
      return;
    }
    set({ focus: assemblyOf(project, focus)?.id ?? null });
    get().select([focus]);
  },

  toggleSelect(id) {
    const { selection } = get();
    set({ selection: selection.includes(id) ? selection.filter((s) => s !== id) : [...selection, id], selectedJoint: null });
  },

  selectJoint(id) {
    set({ selectedJoint: id, selection: [], notice: null });
  },

  fitView() {
    set({ viewVersion: get().viewVersion + 1 });
  },

  toggleCutList() {
    set({ showCutList: !get().showCutList });
  },
  setShowPrint(show) {
    set({ showPrint: show });
  },

  toggleSnapping() {
    const snapping = !get().snapping;
    try {
      localStorage.setItem(SNAP_KEY, snapping ? 'on' : 'off');
    } catch {
      /* ignore */
    }
    set({ snapping });
  },

  toggleXray() {
    set({ xray: !get().xray });
  },

  setToolMode(toolMode) {
    set({ toolMode });
  },

  setPreview(preview) {
    set({ preview });
  },

  setSnapHits(snapHits) {
    const prev = get().snapHits;
    if (prev.length !== snapHits.length || prev.some((id, i) => id !== snapHits[i])) set({ snapHits });
  },

  addPart(stockId) {
    const { project } = get();
    const stock = library(project).get(stockId);
    if (!stock) return;
    const id = nextId('p', project.parts.map((p) => p.id));
    let maxX = -Infinity;
    for (const part of project.parts) {
      const g = geometryOf(project, part);
      if (g) maxX = Math.max(maxX, g.placement.box.max[0]);
    }
    const x = maxX === -Infinity ? 0 : tidy(maxX + 3);
    const sheet = stock.category === 'sheet';
    const part: Part = {
      id,
      name: stock.name,
      stock: stockId,
      length: sheet ? 24 : 24,
      ...(sheet ? { width: 12 } : {}),
      position: [x, 0, 0],
      rotation: [0, 0, 0],
    };
    get().commit((d) => {
      d.parts.push(part);
    });
    set({ selection: [id], selectedJoint: null, viewVersion: get().viewVersion + 1 });
  },

  updatePart(id, patch) {
    const before = get().project;
    get().commit((d) => {
      const part = d.parts.find((p) => p.id === id);
      if (part) applyPatch(part, patch as Record<string, unknown>);
      afterPartEdit(before, d, [id]);
    });
  },

  deleteSelection() {
    const { selection, selectedJoint } = get();
    if (selection.length) {
      get().commit((d) => deleteItems(d, selection));
      set({ selection: [] });
    } else if (selectedJoint) {
      get().deleteJoint(selectedJoint);
    }
  },

  duplicateSelection() {
    const { selection, project } = get();
    const clip = copyItems(project, selection);
    if (!clip) return;
    const into = assemblyOf(project, selection[0]!)?.id ?? null;
    let items: string[] = [];
    get().commit((d) => {
      items = pasteClip(d, clip, [tidy(clip.box.max[0] - clip.box.min[0] + 1), 0, 0], into);
    });
    set({ selection: items });
  },

  copySelection() {
    const { selection, project } = get();
    const clip = copyItems(project, selection);
    if (clip) set({ clipboard: { clip, pastes: 0 }, notice: null });
  },

  paste() {
    const { clipboard, focus, project } = get();
    if (!clipboard) return;
    const { clip } = clipboard;
    const pastes = clipboard.pastes + 1;
    const step = tidy(clip.box.max[0] - clip.box.min[0] + 1);
    const into = focus && isAssembly(project, focus) ? focus : null;
    let items: string[] = [];
    get().commit((d) => {
      items = pasteClip(d, clip, [step * pastes, 0, 0], into);
    });
    set({ clipboard: { clip, pastes }, selection: items, selectedJoint: null });
  },

  moveSelection(delta) {
    const { selection, project } = get();
    const parts = withHingedDoors(project, expandItems(project, selection));
    if (!parts.length || delta.every((x) => Math.abs(x) < 1e-9)) return;
    get().commit((d) => {
      moveParts(d, parts, delta);
      afterPartEdit(project, d, parts);
    });
  },

  turnSelection(turn, center) {
    const { selection, project } = get();
    const parts = withHingedDoors(project, expandItems(project, selection));
    if (!parts.length) return;
    get().commit((d) => {
      turnParts(d, parts, turn, center);
      afterPartEdit(project, d, parts);
    });
  },

  groupSelection(name) {
    const { selection, project } = get();
    if (selection.length < 1) return;
    const n = (project.assemblies?.length ?? 0) + 1;
    let id = '';
    get().commit((d) => {
      id = groupItems(d, selection, name ?? `Assembly ${n}`);
    });
    set({ selection: [id] });
  },

  setHidden(ids, hidden) {
    if (!ids.length) return;
    get().commit((d) => {
      for (const id of ids) {
        const item = d.parts.find((p) => p.id === id) ?? d.assemblies?.find((a) => a.id === id);
        if (!item) continue;
        if (hidden) item.hidden = true;
        else delete item.hidden;
      }
    });
  },

  ungroupSelection() {
    const { selection, project } = get();
    const groups = selection.filter((id) => isAssembly(project, id));
    if (!groups.length) return;
    let members: string[] = [];
    get().commit((d) => {
      for (const id of groups) members.push(...ungroup(d, id));
    });
    members = members.filter((m) => m);
    set({ selection: [...selection.filter((id) => !groups.includes(id)), ...members] });
  },

  renameAssembly(id, name) {
    get().commit((d) => {
      const a = d.assemblies?.find((x) => x.id === id);
      if (a) a.name = name;
    });
  },

  rotateSelection(axis, direction = 1) {
    const { selection, project } = get();
    const turn = quarterTurn(axis, direction);
    get().commit((d) => {
      const all: string[] = [];
      // Each item with its hinged doors. A selected door already carried by its selected case doesn't turn twice.
      const groups = selection.map((id) => ({ id, parts: withHingedDoors(project, expandItems(project, [id])) }));
      const carried = (g: (typeof groups)[number]) =>
        groups.some((o) => o !== g && o.parts.length > g.parts.length && g.parts.every((p) => o.parts.includes(p)));
      for (const g of groups) {
        if (carried(g)) continue;
        const box = itemsBox(project, g.parts);
        if (!box) continue;
        // A single part turns about its own center; anything bigger about a grid point so its parts stay together.
        turnParts(d, g.parts, turn, g.parts.length > 1 ? turnCenter(box) : boxCenter(box));
        all.push(...g.parts);
      }
      afterPartEdit(project, d, all);
    });
  },

  addJoint(draft) {
    get().addJoints([draft]);
    return get().selectedJoint ?? '';
  },

  addJoints(drafts) {
    const { project } = get();
    if (!drafts.length) return;
    const taken = project.joints.map((j) => j.id);
    const joints = drafts.map((draft) => {
      const id = nextId('j', taken);
      taken.push(id);
      return { ...draft, id } as Joint;
    });
    // Each end or edge of a part takes one joint: a new joint replaces any already on the same sides.
    const claimed = new Set(joints.flatMap((j) => jointSides(j).map((s) => `${s.part}|${s.side}`)));
    const replaced = project.joints.filter((j) => jointSides(j).some((s) => claimed.has(`${s.part}|${s.side}`)));
    const gone = new Set(replaced.map((j) => j.id));
    get().commit((d) => {
      d.joints = d.joints.filter((j) => !gone.has(j.id));
      d.joints.push(...joints);
    });
    const names = [...new Set(replaced.map((j) => JOINT_NAMES[j.type]))].join(', ');
    const added = joints.length > 1 ? `Added ${joints.length} joints.` : '';
    const newNames = [...new Set(joints.map((j) => JOINT_NAMES[j.type]))].join(', ');
    const swapped = replaced.length ? `Replaced ${names} with ${newNames}.` : '';
    set({
      selectedJoint: joints.length === 1 ? joints[0]!.id : null,
      selection: joints.length === 1 ? [] : get().selection,
      notice: [added, swapped].filter(Boolean).join(' ') || null,
    });
  },

  fitDoorToOpening(jointId) {
    const { project } = get();
    const j = project.joints.find((x) => x.id === jointId);
    if (!j || j.type !== 'hinge') return 'Not a hinge.';
    if (j.mounting === 'leaf') return 'A drop leaf has no opening to fit; set its size by hand.';
    const visible = visiblePlacements(project, library(project));
    const door = visible.get(j.door);
    const kase = visible.get(j.case);
    if (!door || !kase) return 'The door or case is missing.';
    const p = hingeParams(j, hingedEdgeLength(j.side, door.dims));
    const others = [...visible].filter(([id]) => id !== j.door).map(([id, pl]) => ({ id, box: pl.box }));
    const fit = fitDoor(j, p, door, others, kase);
    if (!fit) return 'No opening found around the door. Place it in (or in front of) the opening first.';
    get().updatePart(j.door, fit);
    return null;
  },

  setSwing(jointId, angle) {
    set({ swing: { ...get().swing, [jointId]: angle } });
  },

  updateJoint(id, patch) {
    get().commit((d) => {
      const joint = d.joints.find((j) => j.id === id);
      if (joint) applyPatch(joint, patch);
    });
  },

  deleteJoint(id) {
    get().commit((d) => {
      d.joints = d.joints.filter((j) => j.id !== id);
    });
    set({ selectedJoint: null });
  },
}));


// Keep a copy in the browser so a reload doesn't lose work.
useStore.subscribe((state, prev) => {
  if (state.project === prev.project && state.fileName === prev.fileName) return;
  try {
    localStorage.setItem(AUTOSAVE_KEY, JSON.stringify({ project: state.project, fileName: state.fileName }));
  } catch {
    /* storage full or unavailable: ignore */
  }
});

// ---- Derived data ---------------------------------------------------------

const solvedCache = new WeakMap<Project, SolvedProject>();

/** Solve once per project version, shared by every component. */
export function solveCached(project: Project): SolvedProject {
  let s = solvedCache.get(project);
  if (!s) {
    s = solve(project);
    solvedCache.set(project, s);
  }
  return s;
}

export function useSolved(): SolvedProject {
  return solveCached(useStore((s) => s.project));
}

export { JOINT_TYPES };
