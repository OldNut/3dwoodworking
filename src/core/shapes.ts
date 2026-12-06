// The real shape of each part: its body (cut to length), plus tenons, minus mortises, dados, rabbets,
// grooves, laps and miters. Described as boxes and triangular prisms in world coordinates, so it can be
// checked here and turned into meshes by the 3D view (or drawings later).

import { atOnHost, partGeometry } from './connect.js';
import type { Feature, JointResult } from './joints/index.js';
import type { Joint, Part, Project, Side, Vec3 } from './model.js';
import { overlapExtents, sidePlanes, type Axis, type Box, type Placement } from './placement.js';
import type { StockLibrary } from './stock.js';

export interface BoxSolid {
  kind: 'box';
  min: Vec3;
  max: Vec3;
}

/** A triangle in the (u, v) plane, extruded along w from w0 to w1. */
export interface PrismSolid {
  kind: 'prism';
  u: Axis;
  v: Axis;
  w: Axis;
  tri: [[number, number], [number, number], [number, number]];
  w0: number;
  w1: number;
}

export type Solid = BoxSolid | PrismSolid;

export interface PartShape {
  id: string;
  /** First entry is the body; any others are added to it (tenons). */
  add: Solid[];
  /** Cut away from the result (mortises, dados, laps...). */
  subtract: Solid[];
}

const EPS = 1e-6;

function box(min: Vec3, max: Vec3): BoxSolid {
  return { kind: 'box', min, max };
}

export function boxVolume(b: Box): number {
  return Math.max(0, b.max[0] - b.min[0]) * Math.max(0, b.max[1] - b.min[1]) * Math.max(0, b.max[2] - b.min[2]);
}

function intersect(a: Box, b: Box): Box | undefined {
  const { lo, hi, extent } = overlapExtents(a, b);
  return extent.every((e) => e > EPS) ? { min: lo, max: hi } : undefined;
}

/** What the shape builder needs: visible placements, allowances and joint results. */
export interface ShapeInput {
  project: Project;
  library: StockLibrary;
  allowances: Map<string, Partial<Record<Side, { amount: number; joint: string }>>>;
  joints: Map<string, JointResult>;
}

export function visiblePlacements(project: Project, library: StockLibrary): Map<string, Placement> {
  const out = new Map<string, Placement>();
  for (const part of project.parts) {
    const stock = library.get(part.stock);
    const g = stock && partGeometry(part, stock);
    if (g) out.set(part.id, g.placement);
  }
  return out;
}

/** Move one side of a box outward by `amount` (negative = inward). */
function extendSide(b: Box, p: Placement, side: Side, amount: number): void {
  const plane = sidePlanes(p).find((s) => s.side === side)!;
  if (plane.sign > 0) b.max[plane.axis] += amount;
  else b.min[plane.axis] -= amount;
}

function copyBox(b: Box): Box {
  return { min: [...b.min] as Vec3, max: [...b.max] as Vec3 };
}

/** A box that starts at a side's plane and runs `depth` outward from it, with the given cross-section. */
function slab(p: Placement, side: Side, from: number, depth: number, cross: Box): Box {
  const plane = sidePlanes(p).find((s) => s.side === side)!;
  const b = copyBox(cross);
  const start = plane.at + plane.sign * from;
  const end = start + plane.sign * depth;
  b.min[plane.axis] = Math.min(start, end);
  b.max[plane.axis] = Math.max(start, end);
  return b;
}

export interface Tenon {
  joint: string;
  part: string;
  host: string;
  box: Box;
}

export interface ShapeResult {
  shapes: Map<string, PartShape>;
  tenons: Tenon[];
  bodies: Map<string, Box>;
}

export function buildShapes(input: ShapeInput): ShapeResult {
  const { project, library, allowances, joints } = input;
  const visible = visiblePlacements(project, library);
  const jointById = new Map(project.joints.map((j) => [j.id, j]));
  const shapes = new Map<string, PartShape>();
  const bodies = new Map<string, Box>();
  const tenons: Tenon[] = [];

  // Bodies: visible box with every allowance except tenons (those are added separately).
  for (const part of project.parts) {
    const p = visible.get(part.id);
    if (!p) continue;
    const body = copyBox(p.box);
    for (const [side, a] of Object.entries(allowances.get(part.id) ?? {}) as Array<[Side, { amount: number; joint: string }]>) {
      if (jointById.get(a.joint)?.type === 'mortise-tenon') continue;
      extendSide(body, p, side, a.amount);
    }
    bodies.set(part.id, body);
    shapes.set(part.id, { id: part.id, add: [box(body.min, body.max)], subtract: [] });
  }

  const sub = (id: string, s: Solid) => shapes.get(id)?.subtract.push(s);
  const add = (id: string, s: Solid) => shapes.get(id)?.add.push(s);

  for (const j of project.joints) {
    const r = joints.get(j.id);
    if (!r) continue;
    switch (j.type) {
      case 'mortise-tenon': {
        const p = visible.get(j.part);
        if (!p) break;
        const t = r.params.tenonThickness as number;
        const len = r.params.tenonLength as number;
        const shoulder = r.params.shoulder as number;
        const depth = r.params.through ? len + 0.001 : (r.params.mortiseDepth as number);
        const cross = copyBox(p.box);
        const ta = p.thicknessDir.axis;
        const mid = (p.box.min[ta] + p.box.max[ta]) / 2;
        cross.min[ta] = mid - t / 2;
        cross.max[ta] = mid + t / 2;
        const wa = p.widthDir.axis;
        cross.min[wa] += shoulder;
        cross.max[wa] -= shoulder;
        const tenon = slab(p, j.end, 0, len, cross);
        add(j.part, box(tenon.min, tenon.max));
        tenons.push({ joint: j.id, part: j.part, host: j.host, box: tenon });
        const mortise = slab(p, j.end, 0, depth, cross);
        sub(j.host, box(mortise.min, mortise.max));
        break;
      }
      case 'dado':
      case 'rabbet': {
        // The joining part's body runs into the host; cut that space out of the host.
        const [inner, outer] =
          j.type === 'dado' ? [j.part, j.host] : j.rabbeted === 'a' ? [j.b.part, j.a.part] : [j.a.part, j.b.part];
        const body = bodies.get(inner);
        const host = visible.get(outer);
        const cut = body && host && intersect(body, host.box);
        if (cut) sub(outer, box(cut.min, cut.max));
        break;
      }
      case 'groove': {
        const p = visible.get(j.panel);
        if (!p) break;
        const width = r.params.width as number;
        const depth = r.params.depth as number;
        const cross = copyBox(p.box);
        const ta = p.thicknessDir.axis;
        const mid = (p.box.min[ta] + p.box.max[ta]) / 2;
        cross.min[ta] = mid - width / 2;
        cross.max[ta] = mid + width / 2;
        const g = slab(p, j.side, 0, depth, cross);
        sub(j.host, box(g.min, g.max));
        break;
      }
      case 'half-lap-corner':
      case 'half-lap-t':
      case 'half-lap-cross': {
        const [ia, ib] = j.type === 'half-lap-t' ? [j.part, j.host] : [j.a.part, j.b.part];
        const pa = visible.get(ia);
        const pb = visible.get(ib);
        const o = pa && pb && intersect(pa.box, pb.box);
        if (!pa || !pb || !o) break;
        const axis = pa.thicknessDir.axis;
        const split = (o.min[axis] + o.max[axis]) / 2;
        const centerA = (pa.box.min[axis] + pa.box.max[axis]) / 2;
        const centerB = (pb.box.min[axis] + pb.box.max[axis]) / 2;
        const [upper, lower] = centerA >= centerB ? [ia, ib] : [ib, ia];
        const low = copyBox(o);
        low.max[axis] = split;
        const high = copyBox(o);
        high.min[axis] = split;
        sub(upper, box(low.min, low.max));
        sub(lower, box(high.min, high.max));
        break;
      }
      case 'miter': {
        const pa = visible.get(j.a.part);
        const pb = visible.get(j.b.part);
        const o = pa && pb && intersect(pa.box, pb.box);
        if (!pa || !pb || !o) break;
        const u = pa.lengthDir.axis;
        const v = pb.lengthDir.axis;
        if (u === v) break;
        const w = ([0, 1, 2] as const).find((x) => x !== u && x !== v)!;
        const ea = sidePlanes(pa).find((s) => s.side === j.a.end)!.at;
        const eb = sidePlanes(pb).find((s) => s.side === j.b.end)!.at;
        const ua = Math.abs(o.min[u] - ea) < Math.abs(o.max[u] - ea) ? o.max[u] : o.min[u]; // inner corner along u
        const vb = Math.abs(o.min[v] - eb) < Math.abs(o.max[v] - eb) ? o.max[v] : o.min[v]; // inner corner along v
        const prism = (tri: PrismSolid['tri']): PrismSolid => ({ kind: 'prism', u, v, w, tri, w0: o.min[w], w1: o.max[w] });
        sub(j.a.part, prism([[ea, eb], [ua, vb], [ea, vb]]));
        sub(j.b.part, prism([[ea, eb], [ua, vb], [ua, eb]]));
        break;
      }
      case 'butt':
      case 'butt-corner':
        break;
    }
  }
  return { shapes, tenons, bodies };
}

// ---- Checks that need positions ---------------------------------------------------

export interface GeometryIssue {
  kind: 'apart' | 'tenons';
  message: string;
  joint?: string;
  part?: string;
}

function touches(a: Box, b: Box, tol = 1 / 64): boolean {
  return overlapExtents(a, b).extent.every((e) => e >= -tol);
}

/** Tenons that run into each other inside a leg, and joined parts that no longer meet. */
export function geometryIssues(input: ShapeInput, result: ShapeResult, names: (id: string) => string): GeometryIssue[] {
  const issues: GeometryIssue[] = [];
  const visible = visiblePlacements(input.project, input.library);

  for (const j of input.project.joints) {
    const ids = jointPartIds(j);
    const [a, b] = ids.map((id) => visible.get(id));
    if (a && b && !touches(a.box, b.box)) {
      issues.push({ kind: 'apart', joint: j.id, message: `${names(ids[0]!)} and ${names(ids[1]!)} no longer meet, but are still joined ("${j.id}")` });
    }
  }

  const { tenons } = result;
  for (let i = 0; i < tenons.length; i++) {
    for (let k = i + 1; k < tenons.length; k++) {
      const s = tenons[i]!;
      const t = tenons[k]!;
      if (s.host !== t.host) continue;
      const o = intersect(s.box, t.box);
      if (o && boxVolume(o) > 1e-6) {
        issues.push({
          kind: 'tenons',
          joint: t.joint,
          part: t.host,
          message: `Tenons on ${names(s.part)} and ${names(t.part)} run into each other inside ${names(s.host)}. Shorten them or miter their ends.`,
        });
      }
    }
  }
  return issues;
}

function jointPartIds(j: Joint): [string, string] {
  switch (j.type) {
    case 'butt':
    case 'mortise-tenon':
    case 'dado':
    case 'half-lap-t':
      return [j.part, j.host];
    case 'groove':
      return [j.panel, j.host];
    default:
      return [j.a.part, j.b.part];
  }
}

/**
 * Where a joint sits along its host, worked out from where the parts are (for shop notes).
 * Returns undefined when the parts don't touch.
 */
export function jointLocation(j: Joint, visible: Map<string, Placement>): { at?: number; atA?: number; atB?: number } | undefined {
  const along = (host: Placement, other: Placement) => {
    if (!touches(host.box, other.box)) return undefined;
    const { lo, hi } = overlapExtents(host.box, other.box);
    const ax = host.lengthDir.axis;
    return atOnHost(host, lo[ax], hi[ax]);
  };
  switch (j.type) {
    case 'butt':
    case 'mortise-tenon':
    case 'dado':
    case 'half-lap-t': {
      const h = visible.get(j.host);
      const p = visible.get(j.part);
      const at = h && p ? along(h, p) : undefined;
      return at === undefined ? undefined : { at };
    }
    case 'half-lap-cross': {
      const a = visible.get(j.a.part);
      const b = visible.get(j.b.part);
      if (!a || !b) return undefined;
      const atA = along(a, b);
      const atB = along(b, a);
      return atA === undefined || atB === undefined ? undefined : { atA, atB };
    }
    default:
      return undefined;
  }
}

export type { Feature, Part };
