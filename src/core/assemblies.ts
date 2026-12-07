// Assemblies: named groups of parts (and other assemblies). These helpers answer "what's in it", "what is it
// in" and change the grouping. Functions that change a project change it in place (use on a draft).

import { partGeometry } from './connect.js';
import { jointParts } from './joints/index.js';
import type { Assembly, Joint, Part, Project, Vec3 } from './model.js';
import { boxCenter, findTurns, mul, placePart, rotationMatrix, type Axis, type Box, type Mat3 } from './placement.js';
import { StockLibrary } from './stock.js';
import { roundTo } from './units.js';

export function assemblyOf(project: Project, id: string): Assembly | undefined {
  return project.assemblies?.find((a) => a.members.includes(id));
}

export function isAssembly(project: Project, id: string): boolean {
  return project.assemblies?.some((a) => a.id === id) ?? false;
}

/** Parts left out of the 3D view: hidden themselves, or inside a hidden assembly. */
export function hiddenParts(project: Project): Set<string> {
  const hiddenAssemblies = (project.assemblies ?? []).filter((a) => a.hidden).map((a) => a.id);
  return new Set([...project.parts.filter((p) => p.hidden).map((p) => p.id), ...expandItems(project, hiddenAssemblies)]);
}

/** The hidden assembly that hides `id` along with it, if any (not counting `id` itself). */
export function hiddenBy(project: Project, id: string): Assembly | undefined {
  return ancestors(project, id)
    .map((a) => project.assemblies?.find((x) => x.id === a))
    .find((a) => a?.hidden);
}

/** The chain of assemblies holding `id`, innermost first. */
export function ancestors(project: Project, id: string): string[] {
  const out: string[] = [];
  for (let a = assemblyOf(project, id); a && !out.includes(a.id); a = assemblyOf(project, a.id)) out.push(a.id);
  return out;
}

/** Every part in an item (a part is just itself). */
export function partsOf(project: Project, id: string, seen = new Set<string>()): string[] {
  if (seen.has(id)) return [];
  seen.add(id);
  const a = project.assemblies?.find((x) => x.id === id);
  if (!a) return project.parts.some((p) => p.id === id) ? [id] : [];
  return a.members.flatMap((m) => partsOf(project, m, seen));
}

/** Parts in a list of items, without repeats. */
export function expandItems(project: Project, ids: string[]): string[] {
  return [...new Set(ids.flatMap((id) => partsOf(project, id)))];
}

/**
 * What clicking a part picks: the part's ancestor that sits directly inside `focus` (the assembly you have
 * gone into), or its outermost assembly when not inside one. Falls back to the outermost when the part isn't
 * in `focus` at all.
 */
export function pickItem(project: Project, partId: string, focus: string | null): string {
  const chain = [partId, ...ancestors(project, partId)];
  if (focus) {
    const i = chain.indexOf(focus);
    if (i > 0) return chain[i - 1]!;
  }
  return chain[chain.length - 1]!;
}

/** The box around an item's parts (visible sizes). */
export function itemsBox(project: Project, ids: string[]): Box | undefined {
  const lib = new StockLibrary(project.stock);
  let box: Box | undefined;
  for (const id of expandItems(project, ids)) {
    const part = project.parts.find((p) => p.id === id);
    const stock = part && lib.get(part.stock);
    const g = part && stock && partGeometry(part, stock);
    if (!g) continue;
    const b = g.placement.box;
    if (!box) box = { min: [...b.min] as Vec3, max: [...b.max] as Vec3 };
    else
      for (let i = 0; i < 3; i++) {
        box.min[i] = Math.min(box.min[i]!, b.min[i]!);
        box.max[i] = Math.max(box.max[i]!, b.max[i]!);
      }
  }
  return box;
}

function nextId(prefix: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  for (let n = 1; ; n++) if (!used.has(`${prefix}${n}`)) return `${prefix}${n}`;
}

function allIds(project: Project): string[] {
  return [...project.parts.map((p) => p.id), ...(project.assemblies ?? []).map((a) => a.id), ...project.joints.map((j) => j.id)];
}

/**
 * Group items into a new assembly. When every item is in the same assembly, the new one goes inside it.
 * Returns the new assembly's id.
 */
export function groupItems(project: Project, ids: string[], name: string): string {
  const assemblies = (project.assemblies ??= []);
  const parents = new Set(ids.map((id) => assemblyOf(project, id)?.id ?? null));
  const shared = parents.size === 1 ? [...parents][0]! : null;
  for (const a of assemblies) a.members = a.members.filter((m) => !ids.includes(m));
  const id = nextId('a', allIds(project));
  assemblies.push({ id, name, members: [...ids] });
  if (shared) assemblies.find((a) => a.id === shared)?.members.push(id);
  return id;
}

/** Dissolve one level: the members go to the assembly's own parent (or the top level). Returns the members. */
export function ungroup(project: Project, id: string): string[] {
  const assemblies = project.assemblies ?? [];
  const a = assemblies.find((x) => x.id === id);
  if (!a) return [];
  const parent = assemblyOf(project, id);
  if (parent) parent.members.splice(parent.members.indexOf(id), 1, ...a.members);
  project.assemblies = assemblies.filter((x) => x.id !== id);
  tidyAssemblies(project);
  return a.members;
}

/** Drop members that no longer exist and assemblies left empty. Removes the list when nothing is left. */
export function tidyAssemblies(project: Project): void {
  if (!project.assemblies) return;
  const parts = new Set(project.parts.map((p) => p.id));
  for (let changed = true; changed; ) {
    changed = false;
    const ids = new Set(project.assemblies.map((a) => a.id));
    for (const a of project.assemblies) {
      const kept = a.members.filter((m) => parts.has(m) || ids.has(m));
      if (kept.length !== a.members.length) {
        a.members = kept;
        changed = true;
      }
    }
    const before = project.assemblies.length;
    project.assemblies = project.assemblies.filter((a) => a.members.length > 0);
    if (project.assemblies.length !== before) changed = true;
  }
  if (project.assemblies.length === 0) delete project.assemblies;
}

/** Delete items (parts, or assemblies with everything in them) and the joints on those parts. */
export function deleteItems(project: Project, ids: string[]): void {
  const parts = new Set(expandItems(project, ids));
  const gone = new Set([...ids, ...ids.flatMap((id) => nestedAssemblies(project, id))]);
  project.parts = project.parts.filter((p) => !parts.has(p.id));
  project.joints = project.joints.filter((j) => !jointParts(j).some((id) => parts.has(id)));
  if (project.assemblies) project.assemblies = project.assemblies.filter((a) => !gone.has(a.id));
  tidyAssemblies(project);
}

function nestedAssemblies(project: Project, id: string): string[] {
  const a = project.assemblies?.find((x) => x.id === id);
  if (!a) return [];
  return [id, ...a.members.flatMap((m) => nestedAssemblies(project, m))];
}

// ---- Copy and paste -------------------------------------------------------------------

/** A self-contained copy of some items: their parts, nested assemblies and the joints between those parts. */
export interface Clip {
  /** Top-level items in the clip. */
  items: string[];
  parts: Part[];
  assemblies: Assembly[];
  joints: Joint[];
  box: Box;
}

export function copyItems(project: Project, ids: string[]): Clip | undefined {
  const box = itemsBox(project, ids);
  if (!box) return undefined;
  const partIds = new Set(expandItems(project, ids));
  const asmIds = new Set(ids.flatMap((id) => nestedAssemblies(project, id)));
  return structuredClone({
    items: ids.filter((id) => partIds.has(id) || asmIds.has(id)),
    parts: project.parts.filter((p) => partIds.has(p.id)),
    assemblies: (project.assemblies ?? []).filter((a) => asmIds.has(a.id)),
    joints: project.joints.filter((j) => jointParts(j).every((id) => partIds.has(id))),
    box,
  });
}

/** Rename every id in a joint (part references only). */
function renameJoint(j: Joint, map: (id: string) => string): Joint {
  const c = structuredClone(j) as Joint & Record<string, unknown>;
  for (const key of ['part', 'host', 'panel', 'door', 'case'] as const) {
    if (typeof c[key] === 'string') c[key] = map(c[key] as string);
  }
  for (const key of ['a', 'b'] as const) {
    const end = c[key] as { part: string } | undefined;
    if (end && typeof end === 'object') end.part = map(end.part);
  }
  return c;
}

/**
 * Add a clip to the project with fresh ids, moved by `offset`. New top-level items go inside `into` (an
 * assembly) when given. Returns the new top-level item ids.
 */
export function pasteClip(project: Project, clip: Clip, offset: Vec3, into: string | null = null): string[] {
  const taken = new Set(allIds(project));
  const rename = new Map<string, string>();
  const fresh = (old: string, prefix: string) => {
    const id = nextId(prefix, taken);
    taken.add(id);
    rename.set(old, id);
    return id;
  };
  for (const p of clip.parts) fresh(p.id, 'p');
  for (const a of clip.assemblies) fresh(a.id, 'a');
  const map = (id: string) => rename.get(id) ?? id;

  for (const p of clip.parts) {
    const pos = p.position ?? [0, 0, 0];
    // A pasted copy is always shown, so you can see where it went.
    const { hidden: _hidden, ...copy } = structuredClone(p);
    project.parts.push({ ...copy, id: map(p.id), position: [pos[0] + offset[0], pos[1] + offset[1], pos[2] + offset[2]] });
  }
  for (const j of clip.joints) project.joints.push({ ...renameJoint(j, map), id: fresh(j.id, 'j') });
  if (clip.assemblies.length) {
    const list = (project.assemblies ??= []);
    for (const a of clip.assemblies) list.push({ id: map(a.id), name: a.name, members: a.members.map(map) });
  }
  const items = clip.items.map(map);
  if (into) project.assemblies?.find((a) => a.id === into)?.members.push(...items);
  return items;
}

// ---- Moving and turning several parts as one ----------------------------------------

const tidy = (x: number) => roundTo(x, 1 / 64) + 0;

/** Move parts by `delta`. */
export function moveParts(project: Project, ids: string[], delta: Vec3): void {
  const lib = new StockLibrary(project.stock);
  for (const id of ids) {
    const part = project.parts.find((p) => p.id === id);
    const stock = part && lib.get(part.stock);
    const g = part && stock && partGeometry(part, stock);
    if (!part || !g) continue;
    const min = g.placement.box.min;
    part.position = [tidy(min[0] + delta[0]), tidy(min[1] + delta[1]), tidy(min[2] + delta[2])];
  }
}

/** A quarter turn about a world axis (direction −1 turns the other way). */
export function quarterTurn(axis: Axis, direction: 1 | -1 = 1): Mat3 {
  const turns: [number, number, number] = [0, 0, 0];
  turns[axis] = direction > 0 ? 1 : 3;
  return rotationMatrix(turns);
}

/**
 * Turn parts rigidly by `turn` (a 90° rotation matrix) about `center`. Pick a center on a 1/32" grid so the
 * parts keep meeting exactly.
 */
export function turnParts(project: Project, ids: string[], turn: Mat3, center: Vec3): void {
  const lib = new StockLibrary(project.stock);
  for (const id of ids) {
    const part = project.parts.find((p) => p.id === id);
    const stock = part && lib.get(part.stock);
    const g = part && stock && partGeometry(part, stock);
    if (!part || !g) continue;
    const c = boxCenter(g.placement.box);
    const rel: Vec3 = [c[0] - center[0], c[1] - center[1], c[2] - center[2]];
    const nc = [0, 1, 2].map((r) => center[r]! + turn[r]![0]! * rel[0] + turn[r]![1]! * rel[1] + turn[r]![2]! * rel[2]) as Vec3;
    const rotation = findTurns(mul(turn, rotationMatrix(part.rotation)));
    const size = placePart(g.placement.dims, [0, 0, 0], rotation).box;
    part.rotation = rotation;
    part.position = [0, 1, 2].map((a) => tidy(nc[a]! - (size.max[a]! - size.min[a]!) / 2)) as Vec3;
  }
}

/** The center of a box, on a 1/32" grid (a good point to turn about). */
export function turnCenter(b: Box): Vec3 {
  return boxCenter(b).map((x) => roundTo(x, 1 / 32)) as Vec3;
}
