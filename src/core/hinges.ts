// Hinges: default hardware sizes, where the door pivots, sizing a door from its opening, and checking
// that it can swing open without hitting anything.

import type { Assembly, HingeJoint, HingeKind, Project, Side, Vec3 } from './model.js';
import { boxCenter, sidePlanes, type Axis, type Box, type Mat3, type Placement } from './placement.js';
import { roundTo } from './units.js';

export const HINGE_NAMES: Record<HingeKind, string> = {
  butt: 'butt',
  european: 'European cup',
  piano: 'piano',
  barrel: 'barrel',
  'no-mortise': 'no-mortise',
};

/** 35 mm cup, the European standard. */
export const CUP_DIAMETER = 35 / 25.4;
export const CUP_DEPTH = 0.5;
/** From the door edge to the near side of the cup bore. */
export const CUP_EDGE = 3 / 16;
/** Depth of a butt hinge leaf mortise. */
export const LEAF_DEPTH = 1 / 16;
/** How far a butt hinge's pin sits in front of the door face. */
const PIN_PROUD = 1 / 8;

export interface HingeParams {
  kind: HingeKind;
  count: number;
  /** Leaf length (butt, no-mortise), hinge length (piano), 0 otherwise. */
  size: number;
  fromEnds: number;
  reveal: number;
  overlay: number;
  maxAngle: number;
}

/** Fill in defaults. `edge` is the length of the door's hinged side. */
export function hingeParams(j: HingeJoint, edge: number): HingeParams {
  const kind = j.kind ?? (j.mounting === 'overlay' ? 'european' : 'butt');
  const fromEnds = j.fromEnds ?? (kind === 'piano' ? 0.5 : edge >= 18 ? 3 : roundTo(edge / 6, 1 / 8));
  const count = kind === 'piano' ? 1 : (j.count ?? (edge <= 40 ? 2 : edge <= 60 ? 3 : 4));
  let size = 0;
  if (kind === 'piano') size = Math.max(0, edge - 2 * fromEnds);
  else if (kind === 'butt' || kind === 'no-mortise') size = j.size ?? (edge <= 12 ? 1.5 : edge <= 30 ? 2.5 : 3);
  return {
    kind,
    count,
    size,
    fromEnds,
    reveal: j.reveal ?? 1 / 16,
    overlay: j.overlay ?? (j.mounting === 'overlay' ? 0.5 : 0),
    maxAngle: j.maxAngle ?? (j.mounting === 'lid' ? 95 : j.mounting === 'leaf' ? 90 : 105),
  };
}

/** Length of the door's hinged side. */
export function hingedEdgeLength(side: Side, dims: { length: number; width: number }): number {
  return side === 'endA' || side === 'endB' ? dims.width : dims.length;
}

/** Centers of the hinges along the hinged side, from `a0` to `a1`. */
export function hingeCenters(p: HingeParams, a0: number, a1: number): number[] {
  if (p.count <= 1) return [(a0 + a1) / 2];
  const first = a0 + p.fromEnds + p.size / 2;
  const last = a1 - p.fromEnds - p.size / 2;
  return Array.from({ length: p.count }, (_, i) => first + ((last - first) * i) / (p.count - 1));
}

// ---- Where it pivots ---------------------------------------------------------------

export interface HingeFrame {
  /** Axis across the hinged side (from the hinges into the door). */
  lateral: Axis;
  /** Along the hinged side (the pin axis). */
  along: Axis;
  /** Through the door's thickness. */
  thick: Axis;
  /** Unit vector from the hinged side into the door. */
  eL: Vec3;
  /** Unit vector out of the door's front (away from the case). */
  eT: Vec3;
  /** Pin axis, eL × eT: turning about it by a positive angle swings the door open. */
  eA: Vec3;
  pivot: Vec3;
  /** The door's hinged side plane, and its outward sign along `lateral`. */
  sideAt: number;
  sideSign: 1 | -1;
  /** Front (out) and back faces of the door along `thick`. */
  front: number;
  back: number;
  /** Which way is out along `thick`. */
  out: 1 | -1;
}

const unit = (axis: Axis, sign: number): Vec3 => {
  const v: Vec3 = [0, 0, 0];
  v[axis] = sign;
  return v;
};
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

export function hingeFrame(j: HingeJoint, p: HingeParams, door: Placement, kase: Placement): HingeFrame {
  const plane = sidePlanes(door).find((s) => s.side === j.side)!;
  const lateral = plane.axis;
  const thick = door.thicknessDir.axis;
  const along = ([0, 1, 2] as const).find((a) => a !== lateral && a !== thick)!;
  const dc = boxCenter(door.box);
  const cc = boxCenter(kase.box);
  // Out of the door's front, away from the case. A drop leaf's "front" is its underside: it swings down.
  let out: 1 | -1 = j.mounting === 'leaf' || dc[thick] - cc[thick] < -1e-9 ? -1 : 1;
  if (j.flip && (j.mounting === 'inset' || j.mounting === 'overlay')) out = out > 0 ? -1 : 1;
  const front = out > 0 ? door.box.max[thick] : door.box.min[thick];
  const back = out > 0 ? door.box.min[thick] : door.box.max[thick];
  const eL = unit(lateral, -plane.sign);
  const eT = unit(thick, out);
  const pivot: Vec3 = [...dc] as Vec3;
  if (j.mounting === 'lid') {
    // The pin sits at the joint line, at the back.
    pivot[lateral] = plane.at;
    pivot[thick] = back;
  } else if (j.mounting === 'leaf') {
    // Hinges under the top, pin at the joint line on the underside: the leaf hangs just outside the top's edge.
    pivot[lateral] = plane.at;
    pivot[thick] = front;
  } else {
    pivot[lateral] = j.mounting === 'inset' ? plane.at + plane.sign * p.reveal : plane.at;
    pivot[thick] = front + out * (p.kind === 'european' ? 0 : PIN_PROUD);
  }
  return { lateral, along, thick, eL, eT, eA: cross(eL, eT), pivot, sideAt: plane.at, sideSign: plane.sign, front, back, out };
}

/** Swing a point open by `deg` degrees about the hinge pin. */
export function swingPoint(f: HingeFrame, q: Vec3, deg: number): Vec3 {
  const t = (deg * Math.PI) / 180;
  const d: Vec3 = [q[0] - f.pivot[0], q[1] - f.pivot[1], q[2] - f.pivot[2]];
  const x = dot(d, f.eL);
  const y = dot(d, f.eT);
  const a = dot(d, f.eA);
  const x2 = x * Math.cos(t) - y * Math.sin(t);
  const y2 = x * Math.sin(t) + y * Math.cos(t);
  return [0, 1, 2].map((i) => f.pivot[i]! + x2 * f.eL[i]! + y2 * f.eT[i]! + a * f.eA[i]!) as Vec3;
}

/** The far front corner line of the door (the free edge), at mid-height: what traces the swing arc. */
export function freeEdgePoint(f: HingeFrame, door: Placement): Vec3 {
  const q = boxCenter(door.box);
  q[f.lateral] = f.sideSign > 0 ? door.box.min[f.lateral] : door.box.max[f.lateral];
  q[f.thick] = f.front;
  return q;
}

// ---- One hinge, ready to use ---------------------------------------------------------

export interface HingeSetup {
  /** The door's placement; for a drop leaf, the box of everything that swings, lying flat. */
  door: Placement;
  kase: Placement;
  /** The joint, with a drop leaf's hinged side filled in. */
  joint: HingeJoint;
  /** Length of the hinged side. */
  edge: number;
  p: HingeParams;
  f: HingeFrame;
}

/** Everything needed to draw, cut, check or price a hinge. Undefined if a part is missing. */
export function hingeSetup(project: Project, j: HingeJoint, visible: Map<string, Placement>): HingeSetup | undefined {
  const kase = visible.get(j.case);
  let door = visible.get(j.door);
  if (!door || !kase) return undefined;
  let joint = j;
  if (j.mounting === 'leaf') {
    const leaf = leafPlacement(project, j, visible);
    if (!leaf) return undefined;
    door = leaf.door;
    joint = { ...j, side: leaf.side };
  }
  const edge = hingedEdgeLength(joint.side, door.dims);
  const p = hingeParams(joint, edge);
  return { door, kase, joint, edge, p, f: hingeFrame(joint, p, door, kase) };
}

function unionBox(boxes: Box[]): Box {
  return {
    min: [0, 1, 2].map((a) => Math.min(...boxes.map((b) => b.min[a]!))) as Vec3,
    max: [0, 1, 2].map((a) => Math.max(...boxes.map((b) => b.max[a]!))) as Vec3,
  };
}

/** How far apart two boxes are along an axis (negative when they overlap). */
function gapAlong(a: Box, b: Box, axis: Axis): number {
  return Math.max(b.min[axis] - a.max[axis], a.min[axis] - b.max[axis]);
}

/**
 * A drop leaf as one flat panel: the box around everything that swings with it, its length along the hinge line
 * (the horizontal axis where it runs alongside the case part) and its width away from it.
 */
export function leafPlacement(project: Project, j: HingeJoint, visible: Map<string, Placement>): { door: Placement; side: Side } | undefined {
  const kase = visible.get(j.case);
  const boxes = swingingParts(project, j)
    .map((id) => visible.get(id)?.box)
    .filter((b): b is Box => !!b);
  if (!kase || !boxes.length) return undefined;
  const box = unionBox(boxes);
  const k = kase.box;
  const lateral: Axis = gapAlong(box, k, 0) >= gapAlong(box, k, 2) ? 0 : 2;
  const along: Axis = lateral === 0 ? 2 : 0;
  const size = (a: Axis) => box.max[a] - box.min[a];
  const rotation: Mat3 = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  rotation[along][0] = 1;
  rotation[1][1] = 1;
  rotation[lateral][2] = 1;
  const door: Placement = {
    dims: { length: size(along), thickness: size(1), width: size(lateral) },
    rotation,
    origin: [...box.min] as Vec3,
    box,
    lengthDir: { axis: along, sign: 1 },
    thicknessDir: { axis: 1, sign: 1 },
    widthDir: { axis: lateral, sign: 1 },
  };
  return { door, side: boxCenter(k)[lateral] < boxCenter(box)[lateral] ? 'edgeA' : 'edgeB' };
}

/** Lying flat: much wider or longer than it is tall (a top or leaf, not a gate, a leg or a side panel). */
function isFlat(b: Box): boolean {
  return 4 * (b.max[1] - b.min[1]) <= Math.max(b.max[0] - b.min[0], b.max[2] - b.min[2]);
}

/** Could `leaf` be a drop leaf on `top`: both lying flat, level, and alongside each other with their edges touching? */
export function canDropLeaf(leaf: Box, top: Box): boolean {
  const tol = 1 / 32;
  if (!isFlat(leaf) || !isFlat(top)) return false;
  if (Math.abs(leaf.max[1] - top.max[1]) > tol) return false;
  return ([0, 2] as const).some((a) => {
    const b = a === 0 ? 2 : 0;
    return Math.abs(gapAlong(leaf, top, a)) <= tol && gapAlong(leaf, top, b) < -1;
  });
}

// ---- Which parts swing ---------------------------------------------------------------

function parentMap(assemblies: Assembly[] | undefined): Map<string, string> {
  const m = new Map<string, string>();
  for (const a of assemblies ?? []) for (const id of a.members) m.set(id, a.id);
  return m;
}

function partsIn(assemblies: Assembly[], id: string): string[] {
  const a = assemblies.find((x) => x.id === id);
  if (!a) return [id];
  return a.members.flatMap((m) => partsIn(assemblies, m));
}

/**
 * The parts that swing with the door: the door itself, or the largest assembly holding the door but not the
 * case (a frame-and-panel door made of several parts).
 */
export function swingingParts(project: Project, j: HingeJoint): string[] {
  const parents = parentMap(project.assemblies);
  const assemblies = project.assemblies ?? [];
  let best: string[] = [j.door];
  for (let a = parents.get(j.door); a; a = parents.get(a)) {
    const parts = partsIn(assemblies, a);
    if (parts.includes(j.case)) break;
    best = parts;
  }
  return best;
}

// ---- Does it hit anything? -----------------------------------------------------------

/** Separating-axis test: does a box turned about a hinge (given by its 8 corners) overlap an axis-aligned box? */
function obbHitsBox(corners: Vec3[], axes: Vec3[], b: Box): boolean {
  const boxAxes: Vec3[] = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];
  const bCorners: Vec3[] = [];
  for (const x of [b.min[0], b.max[0]]) for (const y of [b.min[1], b.max[1]]) for (const z of [b.min[2], b.max[2]]) bCorners.push([x, y, z]);
  const tests = [...boxAxes, ...axes];
  for (const a of axes) for (const c of boxAxes) tests.push(cross(a, c));
  for (const ax of tests) {
    if (Math.hypot(...ax) < 1e-9) continue;
    let aMin = Infinity, aMax = -Infinity, bMin = Infinity, bMax = -Infinity;
    for (const c of corners) {
      const d = dot(c, ax);
      aMin = Math.min(aMin, d);
      aMax = Math.max(aMax, d);
    }
    for (const c of bCorners) {
      const d = dot(c, ax);
      bMin = Math.min(bMin, d);
      bMax = Math.max(bMax, d);
    }
    if (aMax <= bMin + 1e-6 || bMax <= aMin + 1e-6) return false;
  }
  return true;
}

function shrink(b: Box, by: number): Box {
  return { min: b.min.map((v) => v + by) as Vec3, max: b.max.map((v) => v - by) as Vec3 };
}

function boxCorners(b: Box): Vec3[] {
  const out: Vec3[] = [];
  for (const x of [b.min[0], b.max[0]]) for (const y of [b.min[1], b.max[1]]) for (const z of [b.min[2], b.max[2]]) out.push([x, y, z]);
  return out;
}

function boxesOverlap(a: Box, b: Box): boolean {
  return [0, 1, 2].every((i) => a.min[i]! < b.max[i]! && b.min[i]! < a.max[i]!);
}

/** The first angle at which a swinging part hits another part, if any. */
export function swingHit(
  f: HingeFrame,
  maxAngle: number,
  movers: Placement[],
  others: Array<{ id: string; box: Box }>,
): { angle: number; part: string } | undefined {
  const moving = movers.map((m) => shrink(m.box, 1 / 64));
  // Ignore parts the door already touches or overlaps when shut.
  const candidates = others.filter((o) => !moving.some((m) => boxesOverlap(shrink(o.box, -1 / 64), m)));
  for (let deg = 2; deg <= maxAngle + 1e-9; deg += 2) {
    const rotAxes = [swingDir(f, f.eL, deg), swingDir(f, f.eT, deg), f.eA];
    for (const m of moving) {
      const corners = boxCorners(m).map((c) => swingPoint(f, c, deg));
      for (const o of candidates) {
        if (obbHitsBox(corners, rotAxes, shrink(o.box, 1 / 64))) return { angle: deg, part: o.id };
      }
    }
  }
  return undefined;
}

function swingDir(f: HingeFrame, v: Vec3, deg: number): Vec3 {
  const a = swingPoint(f, f.pivot, deg);
  const b = swingPoint(f, [f.pivot[0] + v[0], f.pivot[1] + v[1], f.pivot[2] + v[2]], deg);
  return [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
}

// ---- Fit to the opening -----------------------------------------------------------

export interface DoorFit {
  length: number;
  width: number;
  position: Vec3;
}

const tidy = (x: number) => roundTo(x, 1 / 64) + 0;

/**
 * Size and place the door from its opening: inset → opening minus the reveal all round; overlay → opening plus
 * the overlay; lid → the outside of the walls under it plus the overhang. Sides with nothing there keep the
 * door's current edge. Returns undefined when no opening is found.
 */
export function fitDoor(
  j: HingeJoint,
  p: HingeParams,
  door: Placement,
  others: Array<{ id: string; box: Box }>,
  kase: Placement,
): DoorFit | undefined {
  if (j.mounting === 'leaf') return undefined; // a leaf has no opening; it's sized by hand
  const f = hingeFrame(j, p, door, kase);
  const t = f.thick;
  const [u, v] = [f.lateral, f.along];
  const c = boxCenter(door.box);
  // The slab to look in: the door's own thickness for inset; just behind the door for overlay and lids.
  const slab: [number, number] =
    j.mounting === 'inset'
      ? [door.box.min[t], door.box.max[t]]
      : f.out > 0
        ? [f.back - 0.5, f.back]
        : [f.back, f.back + 0.5];
  const inSlab = others.filter((o) => o.box.max[t] > slab[0] + 1 / 64 && o.box.min[t] < slab[1] - 1 / 64);
  if (!inSlab.length) return undefined;

  const rect: Record<Axis, [number, number]> = {
    0: [door.box.min[0], door.box.max[0]],
    1: [door.box.min[1], door.box.max[1]],
    2: [door.box.min[2], door.box.max[2]],
  };
  if (j.mounting === 'lid') {
    // The walls under the lid: their outside edges.
    const under = inSlab.filter((o) => o.box.max[u] > rect[u][0] && o.box.min[u] < rect[u][1] && o.box.max[v] > rect[v][0] && o.box.min[v] < rect[v][1]);
    if (!under.length) return undefined;
    for (const a of [u, v]) {
      rect[a] = [Math.min(...under.map((o) => o.box.min[a])) - p.overlay, Math.max(...under.map((o) => o.box.max[a])) + p.overlay];
    }
  } else {
    let found = false;
    for (const a of [u, v]) {
      const b = a === u ? v : u;
      const across = inSlab.filter((o) => o.box.min[b] <= c[b] && o.box.max[b] >= c[b]);
      const lo = across.filter((o) => o.box.max[a] <= c[a] + 1e-9).map((o) => o.box.max[a]);
      const hi = across.filter((o) => o.box.min[a] >= c[a] - 1e-9).map((o) => o.box.min[a]);
      const grow = j.mounting === 'inset' ? -p.reveal : p.overlay;
      if (lo.length) {
        rect[a][0] = Math.max(...lo) - grow;
        found = true;
      }
      if (hi.length) {
        rect[a][1] = Math.min(...hi) + grow;
        found = true;
      }
    }
    if (!found) return undefined;
  }
  const size = (a: Axis) => tidy(rect[a][1] - rect[a][0]);
  const position = [tidy(rect[0][0]), tidy(rect[1][0]), tidy(rect[2][0])] as Vec3;
  return { length: size(door.lengthDir.axis), width: size(door.widthDir.axis), position };
}

// ---- Suggesting a hinge ------------------------------------------------------------

/**
 * A hinge for `door` swinging on `kase`: the hinged side is the door side nearest the case; the mounting comes
 * from how they sit (door on top → lid; door in front of the case → overlay; otherwise inset).
 */
export function hingeDraft(door: { id: string; placement: Placement }, kase: { id: string; placement: Placement }): Omit<HingeJoint, 'id'> {
  const d = door.placement;
  const k = kase.placement.box;
  const sides: Side[] = ['endA', 'endB', 'edgeA', 'edgeB'];
  const kc = boxCenter(k);
  // The hinged side is the one closest to the middle of the case part (along that side's axis).
  let best: Side = 'edgeA';
  let bestGap = Infinity;
  for (const s of sides) {
    const plane = sidePlanes(d).find((x) => x.side === s)!;
    const gap = Math.abs(plane.at - kc[plane.axis]);
    if (gap < bestGap - 1e-9) {
      bestGap = gap;
      best = s;
    }
  }
  const t = d.thicknessDir.axis;
  let mounting: HingeJoint['mounting'];
  if (t === 1 && boxCenter(d.box)[1] > boxCenter(k)[1]) mounting = 'lid';
  else {
    const overlapsInPlane = ([0, 1, 2] as const).filter((a) => a !== t).every((a) => d.box.min[a] < k.max[a] - 1e-6 && k.min[a] < d.box.max[a] - 1e-6);
    mounting = overlapsInPlane ? 'overlay' : 'inset';
  }
  return { type: 'hinge', door: door.id, side: best, case: kase.id, mounting };
}

/** Add the doors (and their assemblies) hinged to any of these parts, so a case carries its doors along. */
export function withHingedDoors(project: Project, parts: string[]): string[] {
  const out = new Set(parts);
  for (let grew = true; grew; ) {
    grew = false;
    for (const j of project.joints) {
      if (j.type !== 'hinge' || !out.has(j.case) || out.has(j.door)) continue;
      for (const id of swingingParts(project, j)) out.add(id);
      grew = true;
    }
  }
  return [...out];
}
