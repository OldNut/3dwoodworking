// Edit operations on a project, by name: the same small steps a person takes in the app (add a board, move it,
// join two parts, group them), each checked before it is kept. The AI assistant makes its changes through these;
// tests and scripts can too. The woodworking math (cut sizes, tenons, notes) stays in solve().

import { followAnchors, repairJointEnds } from './anchors.js';
import {
  deleteItems,
  expandItems,
  groupItems,
  isAssembly,
  itemsBox,
  moveParts,
  quarterTurn,
  turnCenter,
  turnParts,
  ungroup,
} from './assemblies.js';
import { partGeometry, suggestJoints, type JointDraft } from './connect.js';
import { buildCutList, formatCutListText } from './cutlist.js';
import { canDropLeaf, fitDoor, hingeDraft, hingedEdgeLength, hingeParams, swingingParts, withHingedDoors } from './hinges.js';
import { JOINT_NAMES, jointParts, jointSides } from './joints/index.js';
import { HINGE_KINDS, JOINT_TYPES, type HingeJoint, type Joint, type JointType, type Part, type Project, type Vec3 } from './model.js';
import { findTurns, mul, rotationMatrix, type Axis, type Box, type Mat3, type Placement } from './placement.js';
import { loadProject, ProjectLoadError } from './project.js';
import { visiblePlacements } from './shapes.js';
import { solve, type SolvedProject } from './solve.js';
import { StockLibrary, type StockCategory } from './stock.js';
import { box, BOX_DEFAULTS, TABLE_BASE_DEFAULTS, tableBase, TemplateError, type BoxParams, type TableBaseParams } from './templates.js';
import { roundTo } from './units.js';

/** A request that can't be carried out; the message says why, in words a person (or the AI) can act on. */
export class EditError extends Error {}

export type WorldAxis = 'x' | 'y' | 'z';
const AXES: readonly WorldAxis[] = ['x', 'y', 'z'];
const axisIndex = (a: WorldAxis): Axis => AXES.indexOf(a) as Axis;

const tidy = (x: number) => roundTo(x, 1 / 64) + 0;

// ---- Reading input ---------------------------------------------------------------

type Input = Record<string, unknown>;

function obj(v: unknown, what = 'input'): Input {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new EditError(`${what} must be an object.`);
  return v as Input;
}

function str(o: Input, key: string, optional: true): string | undefined;
function str(o: Input, key: string, optional?: false): string;
function str(o: Input, key: string, optional = false): string | undefined {
  const v = o[key];
  if (v === undefined || v === null) {
    if (optional) return undefined;
    throw new EditError(`"${key}" is required.`);
  }
  if (typeof v !== 'string' || !v.trim()) throw new EditError(`"${key}" must be a non-empty string.`);
  return v.trim();
}

function num(o: Input, key: string, optional: true): number | undefined;
function num(o: Input, key: string, optional?: false): number;
function num(o: Input, key: string, optional = false): number | undefined {
  const v = o[key];
  if (v === undefined || v === null) {
    if (optional) return undefined;
    throw new EditError(`"${key}" is required.`);
  }
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new EditError(`"${key}" must be a number (decimal inches).`);
  return v;
}

function vec(o: Input, key: string, optional: true): Vec3 | undefined;
function vec(o: Input, key: string, optional?: false): Vec3;
function vec(o: Input, key: string, optional = false): Vec3 | undefined {
  const v = o[key];
  if (v === undefined || v === null) {
    if (optional) return undefined;
    throw new EditError(`"${key}" is required.`);
  }
  if (!Array.isArray(v) || v.length !== 3 || !v.every((x) => typeof x === 'number' && Number.isFinite(x))) {
    throw new EditError(`"${key}" must be [x, y, z] in decimal inches.`);
  }
  return v.map(tidy) as Vec3;
}

function ids(o: Input, key: string): string[] {
  const v = o[key];
  if (!Array.isArray(v) || !v.length || !v.every((x) => typeof x === 'string')) {
    throw new EditError(`"${key}" must be a list of part or assembly ids.`);
  }
  return v as string[];
}

function axis(o: Input, key: string, optional: true): WorldAxis | undefined;
function axis(o: Input, key: string, optional?: false): WorldAxis;
function axis(o: Input, key: string, optional = false): WorldAxis | undefined {
  const v = o[key];
  if (v === undefined || v === null) {
    if (optional) return undefined;
    throw new EditError(`"${key}" is required.`);
  }
  if (typeof v !== 'string' || !AXES.includes(v.toLowerCase() as WorldAxis)) throw new EditError(`"${key}" must be "x", "y" or "z".`);
  return v.toLowerCase() as WorldAxis;
}

// ---- Orientation -------------------------------------------------------------------

/** Quarter turns that lay a part's length along `length` and its thickness along `thickness`. */
export function orientation(length: WorldAxis, thickness: WorldAxis): [number, number, number] {
  if (length === thickness) throw new EditError('A part\'s length and thickness must run along different axes.');
  const e = (a: WorldAxis): Vec3 => [0, 1, 2].map((i) => (i === axisIndex(a) ? 1 : 0)) as Vec3;
  const l = e(length);
  const t = e(thickness);
  const w: Vec3 = [l[1] * t[2] - l[2] * t[1], l[2] * t[0] - l[0] * t[2], l[0] * t[1] - l[1] * t[0]];
  // Columns are where the part's own length, thickness and width axes end up.
  const m = [0, 1, 2].map((r) => [l[r]!, t[r]!, w[r]!]) as Mat3;
  return findTurns(m);
}

const axisName = (p: Placement['lengthDir']) => AXES[p.axis]!;

// ---- Describing a project -----------------------------------------------------------

const n = (x: number) => String(+x.toFixed(4));
const v3 = (v: readonly number[]) => `[${v.map(n).join(', ')}]`;

/** A compact text description of a project for the assistant: every part with where it sits, joints, assemblies, problems. */
export function describeProject(project: Project, solved: SolvedProject = solve(project)): string {
  const lines: string[] = [];
  const lib = solved.library;
  const species = project.settings.defaultSpecies ?? {};
  lines.push(`Project "${project.name}".`);
  const sp = Object.entries(species).map(([k, v]) => `${k}: ${v}`);
  if (sp.length) lines.push(`Default species: ${sp.join(', ')}.`);
  if (project.stock.length) {
    lines.push('Project stock (additions/overrides):');
    for (const s of project.stock) lines.push(`- ${s.id}: ${s.name}, ${n(s.thickness)} thick${s.width ? `, ${n(s.width)} wide` : ''}`);
  }

  const placed = visiblePlacements(project, lib);
  if (!project.parts.length) lines.push('Parts: none yet.');
  else {
    lines.push('Parts (id: name, stock, visible length × width × thickness, which way it runs, bounding box min → max):');
    for (const part of project.parts) {
      const s = solved.parts.find((x) => x.part.id === part.id);
      const p = placed.get(part.id);
      const stock = lib.get(part.stock);
      const size = s ? `${n(s.length)} × ${n(s.width)} × ${n(s.thickness)}` : `${n(part.length)} long`;
      const cut = s && (Math.abs(s.cutLength - s.length) > 1e-6 || Math.abs(s.cutWidth - s.width) > 1e-6) ? ` (cut ${n(s.cutLength)} × ${n(s.cutWidth)})` : '';
      const dirs = p ? `length along ${axisName(p.lengthDir)}, thickness along ${axisName(p.thicknessDir)}` : '';
      const where = p ? `box ${v3(p.box.min)} → ${v3(p.box.max)}` : '';
      const sp = part.species ? `, ${part.species}` : '';
      lines.push(`- ${part.id}: "${part.name}", ${stock?.name ?? part.stock} (${part.stock}${sp}), ${size}${cut}, ${dirs}, ${where}`);
    }
  }

  if (project.joints.length) {
    lines.push('Joints (id: type, parts, settings):');
    for (const j of project.joints) {
      const name = (id: string) => project.parts.find((p) => p.id === id)?.name ?? id;
      const { id, type, ...rest } = j;
      lines.push(`- ${id}: ${JOINT_NAMES[type]} between ${jointParts(j).map((p) => `${p} "${name(p)}"`).join(' and ')} ${JSON.stringify(rest)}`);
    }
  }
  if (project.assemblies?.length) {
    lines.push('Assemblies (id: name, members):');
    for (const a of project.assemblies) lines.push(`- ${a.id}: "${a.name}", members ${a.members.join(', ')}`);
  }
  const all = itemsBox(project, project.parts.map((p) => p.id));
  if (all) lines.push(`Overall: ${v3(all.min)} → ${v3(all.max)} (width X ${n(all.max[0] - all.min[0])}, height Y ${n(all.max[1] - all.min[1])}, depth Z ${n(all.max[2] - all.min[2])}).`);
  lines.push(problems(solved));
  return lines.join('\n');
}

/** "No problems." or a list of the solver's errors and warnings. */
export function problems(solved: SolvedProject): string {
  if (!solved.issues.length) return 'Problems: none.';
  return ['Problems:', ...solved.issues.map((i) => `- ${i.level}: ${i.message}`)].join('\n');
}

// ---- The editor ------------------------------------------------------------------------

/** Joint fields an edit may not set directly (they say which parts and ends are joined). */
const STRUCTURAL = new Set(['id', 'type', 'part', 'host', 'end', 'a', 'b', 'panel', 'door', 'case']);

/**
 * Applies named edits to its own copy of a project. Each edit either succeeds completely (and the result still
 * loads as a valid project) or changes nothing and throws an EditError.
 */
export class ProjectEditor {
  project: Project;
  /** How many edits changed the project. */
  changes = 0;

  constructor(project: Project) {
    this.project = structuredClone(project);
  }

  solved(): SolvedProject {
    return solve(this.project);
  }

  /** Run one edit by name. Returns a short message for the caller. */
  apply(name: string, rawInput: unknown): string {
    const input = obj(rawInput ?? {});
    switch (name) {
      case 'describe_project':
        return describeProject(this.project);
      case 'cut_list': {
        const s = this.solved();
        return formatCutListText(buildCutList(s), s.issues);
      }
      case 'add_part':
        return this.change((d) => addPart(d, input));
      case 'update_part':
        return this.change((d, before) => updatePart(d, before, input));
      case 'move_items':
        return this.change((d, before) => moveItems(d, before, input));
      case 'turn_items':
        return this.change((d, before) => turnItems(d, before, input));
      case 'remove_items':
        return this.change((d) => removeItems(d, input));
      case 'join_parts':
        return this.change((d) => joinParts(d, input));
      case 'update_joint':
        return this.change((d) => updateJoint(d, input));
      case 'remove_joint':
        return this.change((d) => removeJoint(d, input));
      case 'fit_door':
        return this.change((d, before) => fitDoorEdit(d, before, input));
      case 'group_items':
        return this.change((d) => groupEdit(d, input));
      case 'ungroup':
        return this.change((d) => ungroupEdit(d, input));
      case 'rename_assembly':
        return this.change((d) => renameAssembly(d, input));
      case 'set_project':
        return this.change((d) => setProject(d, input));
      case 'start_from_template':
        return this.change((d) => startFromTemplate(d, input));
      default:
        throw new EditError(`There's no edit called "${name}".`);
    }
  }

  /** Make a change on a copy; keep it only if the result is still a valid project. */
  private change(edit: (draft: Project, before: Project) => string): string {
    const before = this.project;
    const draft = structuredClone(before);
    const message = edit(draft, before);
    try {
      loadProject(JSON.parse(JSON.stringify(draft)));
    } catch (e) {
      if (e instanceof ProjectLoadError) throw new EditError(`That would make the project invalid: ${e.message}`);
      throw e;
    }
    this.project = draft;
    this.changes++;
    return message;
  }
}

// ---- Edits -------------------------------------------------------------------------------

function library(p: Project) {
  return new StockLibrary(p.stock);
}

function partOf(p: Project, id: string): Part {
  const part = p.parts.find((x) => x.id === id);
  if (!part) throw new EditError(`There's no part "${id}".`);
  return part;
}

function placementOf(p: Project, part: Part): Placement {
  const stock = library(p).get(part.stock);
  const g = stock && partGeometry(part, stock);
  if (!g) throw new EditError(`Part "${part.id}" needs a width (sheet goods have no standard width).`);
  return g.placement;
}

function takenIds(p: Project): Set<string> {
  return new Set([...p.parts.map((x) => x.id), ...p.joints.map((x) => x.id), ...(p.assemblies ?? []).map((a) => a.id)]);
}

function nextId(prefix: string, taken: Set<string>): string {
  for (let i = 1; ; i++) if (!taken.has(`${prefix}${i}`)) return `${prefix}${i}`;
}

function checkStock(p: Project, stockId: string, width: number | undefined) {
  const stock = library(p).get(stockId);
  if (!stock) throw new EditError(`Unknown stock "${stockId}". Use an id from the stock list, e.g. "s4s-1x4" or "sheet-ply-3-4".`);
  if (stock.category === 'sheet' && width === undefined) throw new EditError(`Sheet goods need a "width" (${stock.name}).`);
  return stock;
}

function addPart(d: Project, o: Input): string {
  const taken = takenIds(d);
  const wanted = str(o, 'id', true);
  if (wanted && taken.has(wanted)) throw new EditError(`The id "${wanted}" is already used.`);
  const id = wanted ?? nextId('p', taken);
  const stockId = str(o, 'stock');
  const width = num(o, 'width', true);
  checkStock(d, stockId, width);
  const length = num(o, 'length');
  if (length <= 0 || (width !== undefined && width <= 0)) throw new EditError('Sizes must be more than 0.');
  const part: Part = {
    id,
    name: str(o, 'name'),
    stock: stockId,
    length: tidy(length),
    ...(width !== undefined ? { width: tidy(width) } : {}),
    ...(str(o, 'species', true) ? { species: str(o, 'species', true) } : {}),
    position: vec(o, 'at'),
    rotation: orientation(axis(o, 'length_along'), axis(o, 'thickness_along')),
  };
  d.parts.push(part);
  const into = str(o, 'assembly', true);
  if (into) {
    const a = d.assemblies?.find((x) => x.id === into);
    if (!a) throw new EditError(`There's no assembly "${into}".`);
    a.members.push(id);
  }
  const b = placementOf(d, part).box;
  return `Added ${id} "${part.name}", box ${v3(b.min)} → ${v3(b.max)}.`;
}

function updatePart(d: Project, before: Project, o: Input): string {
  const id = str(o, 'id');
  const part = partOf(d, id);
  const old = placementOf(d, part);
  const name = str(o, 'name', true);
  if (name) part.name = name;
  const stock = str(o, 'stock', true);
  const width = num(o, 'width', true);
  if (stock) {
    checkStock(d, stock, width ?? part.width);
    part.stock = stock;
  }
  const length = num(o, 'length', true);
  if (length !== undefined) {
    if (length <= 0) throw new EditError('Length must be more than 0.');
    part.length = tidy(length);
  }
  if (width !== undefined) {
    if (width <= 0) throw new EditError('Width must be more than 0.');
    part.width = tidy(width);
  }
  if (o.species === null || o.species === '') delete part.species;
  else if (str(o, 'species', true)) part.species = str(o, 'species', true);

  const la = axis(o, 'length_along', true);
  const ta = axis(o, 'thickness_along', true);
  if (la || ta) part.rotation = orientation(la ?? axisName(old.lengthDir), ta ?? axisName(old.thicknessDir));
  // Unless told where, a part keeps its min corner when it changes size or turns.
  part.position = vec(o, 'at', true) ?? (part.position ? [...part.position] : [0, 0, 0]);
  repairJointEnds(d, [id]);
  const followed = followAnchors(before, d, [id]);
  const b = placementOf(d, part).box;
  const also = followed.length ? ` Joined parts that followed: ${followed.join(', ')}.` : '';
  return `Updated ${id}, box ${v3(b.min)} → ${v3(b.max)}.${also}`;
}

function existing(d: Project, list: string[]): string[] {
  const missing = list.filter((id) => !d.parts.some((p) => p.id === id) && !isAssembly(d, id));
  if (missing.length) throw new EditError(`Not found: ${missing.join(', ')}.`);
  return list;
}

function moveItems(d: Project, before: Project, o: Input): string {
  const items = existing(d, ids(o, 'items'));
  const by = vec(o, 'by');
  const parts = withHingedDoors(d, expandItems(d, items));
  moveParts(d, parts, by);
  const followed = followAnchors(before, d, parts);
  const also = followed.length ? ` Joined parts that followed: ${followed.join(', ')}.` : '';
  return `Moved ${parts.length} part(s) by ${v3(by)}.${also}`;
}

function turnItems(d: Project, before: Project, o: Input): string {
  const items = existing(d, ids(o, 'items'));
  const a = axisIndex(axis(o, 'axis'));
  const quarter = num(o, 'quarter_turns');
  if (![1, 2, 3, -1, -2, -3].includes(quarter)) throw new EditError('"quarter_turns" must be 1, 2 or 3 (or negative).');
  const parts = withHingedDoors(d, expandItems(d, items));
  const box0 = itemsBox(d, parts)!;
  let turn = rotationMatrix([0, 0, 0]);
  for (let i = 0; i < Math.abs(quarter); i++) turn = mul(quarterTurn(a, quarter > 0 ? 1 : -1), turn);
  turnParts(d, parts, turn, turnCenter(box0));
  repairJointEnds(d, parts);
  followAnchors(before, d, parts);
  const b = itemsBox(d, parts)!;
  return `Turned ${parts.length} part(s) ${Math.abs(quarter) * 90}° about ${AXES[a]}; they now fill ${v3(b.min)} → ${v3(b.max)}.`;
}

function removeItems(d: Project, o: Input): string {
  const items = existing(d, ids(o, 'items'));
  const parts = expandItems(d, items);
  deleteItems(d, items);
  return `Removed ${parts.length} part(s) and their joints.`;
}

/** Add a joint; any joint already on the same end or edge of a part is replaced (each side takes one joint). */
function addJointReplacing(d: Project, draft: JointDraft): { id: string; replaced: Joint[] } {
  const id = nextId('j', takenIds(d));
  const joint = { ...draft, id } as Joint;
  const claimed = new Set(jointSides(joint).map((s) => `${s.part}|${s.side}`));
  const replaced = d.joints.filter((j) => jointSides(j).some((s) => claimed.has(`${s.part}|${s.side}`)));
  d.joints = d.joints.filter((j) => !replaced.includes(j));
  d.joints.push(joint);
  return { id, replaced };
}

function jointOptions(o: Input, type: JointType): Record<string, unknown> {
  const raw = o.options === undefined || o.options === null ? {} : obj(o.options, '"options"');
  for (const key of Object.keys(raw)) {
    if (STRUCTURAL.has(key)) throw new EditError(`"${key}" can't be set in options; it comes from where the parts sit.`);
    if (key === 'side' && type !== 'hinge') throw new EditError('"side" can only be set on hinges.');
  }
  return raw;
}

function applyOptions(j: Record<string, unknown>, options: Record<string, unknown>) {
  for (const [k, v] of Object.entries(options)) {
    if (v === null || v === '') delete j[k];
    else j[k] = typeof v === 'number' ? tidy(v) : v;
  }
}

function joinParts(d: Project, o: Input): string {
  const a = partOf(d, str(o, 'a'));
  const b = partOf(d, str(o, 'b'));
  const type = str(o, 'type') as JointType;
  if (!JOINT_TYPES.includes(type)) throw new EditError(`Unknown joint type "${type}". Types: ${JOINT_TYPES.join(', ')}.`);
  const options = jointOptions(o, type);
  const pa = placementOf(d, a);
  const pb = placementOf(d, b);

  let draft: JointDraft;
  if (type === 'hinge') {
    draft = hingeDraft({ id: a.id, placement: pa }, { id: b.id, placement: pb });
    // Level beside it, alongside: a drop leaf (everything that swings with `a` counts).
    const visible = visiblePlacements(d, library(d));
    const swings = swingingParts(d, { ...draft, id: '' } as HingeJoint)
      .map((id) => visible.get(id)?.box)
      .filter((x): x is Box => !!x);
    const leafBox: Box = {
      min: [0, 1, 2].map((i) => Math.min(...swings.map((x) => x.min[i]!))) as Vec3,
      max: [0, 1, 2].map((i) => Math.max(...swings.map((x) => x.max[i]!))) as Vec3,
    };
    if (swings.length && canDropLeaf(leafBox, pb.box)) draft = { ...draft, mounting: 'leaf' };
    if (options.kind !== undefined && !HINGE_KINDS.includes(options.kind as never)) throw new EditError(`Hinge kinds: ${HINGE_KINDS.join(', ')}.`);
  } else {
    const c = suggestJoints({ id: a.id, name: a.name, placement: pa }, { id: b.id, name: b.name, placement: pb });
    const found = c.suggestions.find((s) => s.joint.type === type);
    if (!found) {
      const offered = [...new Set(c.suggestions.map((s) => s.joint.type))];
      throw new EditError(
        `${c.description} ${offered.length ? `Joints that fit here: ${offered.join(', ')}.` : 'Move them so a face, end or edge of one sits exactly against the other, with no gap or overlap (except where one part crosses or sits in another).'}`,
      );
    }
    draft = structuredClone(found.joint);
    // Corner joints: let the caller say which part runs to the outside corner.
    const pick = str(o, 'outside', true);
    if (pick) {
      const which = pick === a.id ? 'a' : pick === b.id ? 'b' : undefined;
      if (!which) throw new EditError('"outside" must be the id of one of the two parts.');
      const ends = draft as { a?: { part: string }; b?: { part: string } };
      const side = ends.a?.part === pick ? 'a' : ends.b?.part === pick ? 'b' : which;
      if (draft.type === 'butt-corner') draft.overlap = side;
      else if (draft.type === 'rabbet') draft.rabbeted = side;
      else throw new EditError('"outside" only applies to butt-corner and rabbet joints.');
    }
  }
  applyOptions(draft as unknown as Record<string, unknown>, options);
  const { id, replaced } = addJointReplacing(d, draft);
  const was = replaced.length ? ` It replaced ${replaced.map((j) => `${j.id} (${JOINT_NAMES[j.type]})`).join(', ')}.` : '';
  const j = d.joints.find((x) => x.id === id)!;
  const { id: _id, type: _t, ...rest } = j;
  return `Added ${id}: ${JOINT_NAMES[type]} ${JSON.stringify(rest)}.${was}`;
}

function jointOf(d: Project, id: string): Joint {
  const j = d.joints.find((x) => x.id === id);
  if (!j) throw new EditError(`There's no joint "${id}".`);
  return j;
}

function updateJoint(d: Project, o: Input): string {
  const j = jointOf(d, str(o, 'id'));
  applyOptions(j as unknown as Record<string, unknown>, jointOptions(o, j.type));
  return `Updated ${j.id}.`;
}

function removeJoint(d: Project, o: Input): string {
  const j = jointOf(d, str(o, 'id'));
  d.joints = d.joints.filter((x) => x !== j);
  return `Removed ${j.id}.`;
}

function fitDoorEdit(d: Project, before: Project, o: Input): string {
  const j = jointOf(d, str(o, 'joint'));
  if (j.type !== 'hinge') throw new EditError(`${j.id} isn't a hinge.`);
  if (j.mounting === 'leaf') throw new EditError('A drop leaf has no opening to fit; size it with update_part.');
  const visible = visiblePlacements(d, library(d));
  const door = visible.get(j.door);
  const kase = visible.get(j.case);
  if (!door || !kase) throw new EditError('The door or the case is missing.');
  const p = hingeParams(j, hingedEdgeLength(j.side, door.dims));
  const others = [...visible].filter(([id]) => id !== j.door).map(([id, pl]) => ({ id, box: pl.box }));
  const fit = fitDoor(j, p, door, others, kase);
  if (!fit) throw new EditError('No opening found around the door. Place it in (or in front of) the opening first.');
  const part = partOf(d, j.door);
  Object.assign(part, fit);
  repairJointEnds(d, [part.id]);
  followAnchors(before, d, [part.id]);
  const b = placementOf(d, part).box;
  return `Fitted ${part.id} to its opening: ${n(part.length)} × ${n(part.width ?? 0)}, box ${v3(b.min)} → ${v3(b.max)}.`;
}

function groupEdit(d: Project, o: Input): string {
  const items = existing(d, ids(o, 'items'));
  const id = groupItems(d, items, str(o, 'name'));
  return `Grouped into assembly ${id}.`;
}

function ungroupEdit(d: Project, o: Input): string {
  const id = str(o, 'id');
  if (!isAssembly(d, id)) throw new EditError(`There's no assembly "${id}".`);
  const members = ungroup(d, id);
  return `Ungrouped ${id}; its members (${members.join(', ')}) are loose now.`;
}

function renameAssembly(d: Project, o: Input): string {
  const id = str(o, 'id');
  const a = d.assemblies?.find((x) => x.id === id);
  if (!a) throw new EditError(`There's no assembly "${id}".`);
  a.name = str(o, 'name');
  return `Renamed ${id} to "${a.name}".`;
}

const CATEGORIES: readonly StockCategory[] = ['construction', 's4s', 'sheet'];

function setProject(d: Project, o: Input): string {
  const name = str(o, 'name', true);
  if (name) d.name = name;
  if (o.species !== undefined) {
    const sp = obj(o.species, '"species"');
    const out = { ...(d.settings.defaultSpecies ?? {}) };
    for (const [k, v] of Object.entries(sp)) {
      if (!CATEGORIES.includes(k as StockCategory)) throw new EditError(`Species categories: ${CATEGORIES.join(', ')}.`);
      if (v === null || v === '') delete out[k as StockCategory];
      else if (typeof v === 'string') out[k as StockCategory] = v.trim();
      else throw new EditError('Species must be names, e.g. "Poplar".');
    }
    d.settings.defaultSpecies = out;
  }
  return 'Updated the project settings.';
}

function startFromTemplate(d: Project, o: Input): string {
  const template = str(o, 'template');
  const params = obj(o.params ?? {}, '"params"');
  let made: Project;
  try {
    if (template === 'table') made = tableBase({ ...TABLE_BASE_DEFAULTS, ...(params as Partial<TableBaseParams>) });
    else if (template === 'box') made = box({ ...BOX_DEFAULTS, ...(params as Partial<BoxParams>) });
    else throw new EditError('Templates: "table" or "box".');
  } catch (e) {
    if (e instanceof TemplateError) throw new EditError(e.message);
    if (e instanceof EditError) throw e;
    throw new EditError(`Those template settings don't work: ${(e as Error).message}`);
  }
  // Keep the project's own settings (species) unless the template brought its own name.
  Object.assign(d, { ...made, settings: { ...made.settings, ...d.settings } });
  return `Started from the ${template} template: ${d.parts.length} parts, ${d.joints.length} joints.`;
}

// ---- What changed ----------------------------------------------------------------------

/** A short list of what an edit session changed, e.g. ["Added 4 parts: Leg ×4", "Resized Front apron"]. */
export function summarizeChanges(before: Project, after: Project): string[] {
  const out: string[] = [];
  const names = (ps: Part[]) => {
    const count = new Map<string, number>();
    for (const p of ps) count.set(p.name, (count.get(p.name) ?? 0) + 1);
    return [...count].map(([name, k]) => (k > 1 ? `${name} ×${k}` : name)).join(', ');
  };
  const was = new Map(before.parts.map((p) => [p.id, p]));
  const now = new Map(after.parts.map((p) => [p.id, p]));
  const added = after.parts.filter((p) => !was.has(p.id));
  const removed = before.parts.filter((p) => !now.has(p.id));
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const resized = after.parts.filter((p) => {
    const o = was.get(p.id);
    return o && (o.length !== p.length || o.width !== p.width || o.stock !== p.stock);
  });
  const moved = after.parts.filter((p) => {
    const o = was.get(p.id);
    return o && !resized.includes(p) && (!same(o.position, p.position) || !same(o.rotation, p.rotation));
  });
  const plural = (k: number, word: string) => `${k} ${word}${k === 1 ? '' : 's'}`;
  if (added.length) out.push(`Added ${plural(added.length, 'part')}: ${names(added)}`);
  if (removed.length) out.push(`Removed ${plural(removed.length, 'part')}: ${names(removed)}`);
  if (resized.length) out.push(`Resized ${names(resized)}`);
  if (moved.length) out.push(`Moved ${names(moved)}`);

  const jWas = new Map(before.joints.map((j) => [j.id, j]));
  const jNow = new Map(after.joints.map((j) => [j.id, j]));
  const jAdded = after.joints.filter((j) => !jWas.has(j.id));
  const jRemoved = before.joints.filter((j) => !jNow.has(j.id));
  const jChanged = after.joints.filter((j) => jWas.has(j.id) && !same(jWas.get(j.id), j));
  const kinds = (js: Joint[]) => [...new Set(js.map((j) => JOINT_NAMES[j.type].toLowerCase()))].join(', ');
  if (jAdded.length) out.push(`Added ${plural(jAdded.length, 'joint')} (${kinds(jAdded)})`);
  if (jRemoved.length) out.push(`Removed ${plural(jRemoved.length, 'joint')} (${kinds(jRemoved)})`);
  if (jChanged.length) out.push(`Changed ${plural(jChanged.length, 'joint')}`);
  if (!same(before.assemblies ?? [], after.assemblies ?? [])) out.push('Changed assemblies');
  if (before.name !== after.name || !same(before.settings, after.settings)) out.push('Changed project settings');
  return out;
}
