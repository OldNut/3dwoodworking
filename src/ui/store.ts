// App state: the project, undo history, selection and file info.

import { create } from 'zustand';
import {
  JOINT_TYPES,
  jointSides,
  PROJECT_FORMAT,
  PROJECT_VERSION,
  partGeometry,
  rotateAboutCenter,
  solve,
  StockLibrary,
  JOINT_NAMES,
  followAnchors,
  repairJointEnds,
  type Axis,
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
  /** Selected part ids. */
  selection: string[];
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

  commit(change: (draft: Project) => void): void;
  replaceProject(project: Project, fileName: string | null): void;
  undo(): void;
  redo(): void;
  markSaved(fileName: string): void;

  select(ids: string[]): void;
  toggleSelect(id: string): void;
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
  rotateSelection(axis: Axis, direction?: 1 | -1): void;

  addJoint(draft: JointDraft): string;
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

  commit(change) {
    const { project, past } = get();
    const draft = structuredClone(project);
    change(draft);
    set({ project: draft, past: [...past, project].slice(-HISTORY_LIMIT), future: [], dirty: true });
  },

  replaceProject(project, fileName) {
    set({
      project,
      past: [],
      future: [],
      selection: [],
      selectedJoint: null,
      fileName,
      dirty: false,
      viewVersion: get().viewVersion + 1,
    });
  },

  undo() {
    const { past, project, future } = get();
    const prev = past.at(-1);
    if (!prev) return;
    set({ project: prev, past: past.slice(0, -1), future: [project, ...future], dirty: true });
    get().select(get().selection); // drop selections of parts that no longer exist
  },

  redo() {
    const { past, project, future } = get();
    const next = future[0];
    if (!next) return;
    set({ project: next, past: [...past, project], future: future.slice(1), dirty: true });
    get().select(get().selection);
  },

  markSaved(fileName) {
    set({ fileName, dirty: false });
  },

  select(ids) {
    const { project, selectedJoint } = get();
    const exists = new Set(project.parts.map((p) => p.id));
    const jointExists = project.joints.some((j) => j.id === selectedJoint);
    set({
      selection: ids.filter((id) => exists.has(id)),
      selectedJoint: jointExists && ids.length === 0 ? selectedJoint : null,
      notice: null,
    });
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
      const gone = new Set(selection);
      get().commit((d) => {
        d.parts = d.parts.filter((p) => !gone.has(p.id));
        d.joints = d.joints.filter((j) => !jointTouches(j, gone));
      });
      set({ selection: [] });
    } else if (selectedJoint) {
      get().deleteJoint(selectedJoint);
    }
  },

  duplicateSelection() {
    const { selection, project } = get();
    if (!selection.length) return;
    const taken = project.parts.map((p) => p.id);
    const copies: Part[] = [];
    for (const id of selection) {
      const part = project.parts.find((p) => p.id === id);
      const g = part && geometryOf(project, part);
      if (!part || !g) continue;
      const newId = nextId('p', [...taken, ...copies.map((c) => c.id)]);
      const size = g.placement.box.max[0] - g.placement.box.min[0];
      const pos = g.placement.box.min;
      copies.push({ ...structuredClone(part), id: newId, position: [tidy(pos[0] + size + 1), pos[1], pos[2]] });
    }
    get().commit((d) => {
      d.parts.push(...copies);
    });
    set({ selection: copies.map((c) => c.id) });
  },

  rotateSelection(axis, direction = 1) {
    const { selection, project } = get();
    get().commit((d) => {
      for (const id of selection) {
        const part = d.parts.find((p) => p.id === id);
        const g = part && geometryOf(project, part);
        if (!part || !g) continue;
        const next = rotateAboutCenter(g.placement.dims, g.placement.box.min as Vec3, part.rotation ?? [0, 0, 0], axis, direction);
        part.rotation = next.rotation;
        part.position = next.position;
      }
      afterPartEdit(project, d, selection);
    });
  },

  addJoint(draft) {
    const { project } = get();
    const id = nextId('j', project.joints.map((j) => j.id));
    const joint = { ...draft, id } as Joint;
    // Each end or edge of a part takes one joint: a new joint replaces any already on the same sides.
    const claimed = new Set(jointSides(joint).map((s) => `${s.part}|${s.side}`));
    const replaced = project.joints.filter((j) => jointSides(j).some((s) => claimed.has(`${s.part}|${s.side}`)));
    const gone = new Set(replaced.map((j) => j.id));
    get().commit((d) => {
      d.joints = d.joints.filter((j) => !gone.has(j.id));
      d.joints.push(joint);
    });
    const names = [...new Set(replaced.map((j) => JOINT_NAMES[j.type]))].join(', ');
    set({ selectedJoint: id, selection: [], notice: replaced.length ? `Replaced ${names} with ${JOINT_NAMES[joint.type]}.` : null });
    return id;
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

function jointTouches(j: Joint, ids: Set<string>): boolean {
  switch (j.type) {
    case 'groove':
      return ids.has(j.panel) || ids.has(j.host);
    case 'butt':
    case 'mortise-tenon':
    case 'dado':
    case 'half-lap-t':
      return ids.has(j.part) || ids.has(j.host);
    default:
      return ids.has(j.a.part) || ids.has(j.b.part);
  }
}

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
