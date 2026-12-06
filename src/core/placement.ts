// Where parts sit in 3D. Parts only turn in 90° steps, so every part is an axis-aligned box
// and all the math here is exact (rotation matrices hold only 0, 1 and −1).

import type { QuarterTurns, Side, Vec3 } from './model.js';
import { roundTo } from './units.js';

export type Axis = 0 | 1 | 2;
export const AXIS_NAMES = ['X', 'Y', 'Z'] as const;

/** A world direction along one axis. */
export interface AxisDir {
  axis: Axis;
  sign: 1 | -1;
}

export interface Box {
  min: Vec3;
  max: Vec3;
}

/** Rows of a 3×3 matrix. */
export type Mat3 = [Vec3, Vec3, Vec3];

/** The six sides of a part's box: the four a joint can change, plus its two faces. */
export type BoxSide = Side | 'faceA' | 'faceB';

export interface SidePlane {
  side: BoxSide;
  axis: Axis;
  /** World coordinate of the plane along `axis`. */
  at: number;
  /** Outward direction along `axis`. */
  sign: 1 | -1;
}

export interface PartDims {
  length: number;
  thickness: number;
  width: number;
}

export interface Placement {
  dims: PartDims;
  rotation: Mat3;
  /** World position of the part's local (0,0,0): end A, bottom face, edge A corner. */
  origin: Vec3;
  box: Box;
  /** World direction of the part's length (end A → end B), thickness (face A → B) and width (edge A → B). */
  lengthDir: AxisDir;
  thicknessDir: AxisDir;
  widthDir: AxisDir;
}

const COS = [1, 0, -1, 0];
const SIN = [0, 1, 0, -1];

function mul(a: Mat3, b: Mat3): Mat3 {
  const out: number[][] = [];
  for (let r = 0; r < 3; r++) {
    out.push([0, 1, 2].map((c) => a[r]![0] * b[0]![c]! + a[r]![1] * b[1]![c]! + a[r]![2] * b[2]![c]!));
  }
  return out as Mat3;
}

const turns = (q: number) => ((Math.round(q) % 4) + 4) % 4;

/** Rotation matrix for quarter turns, same convention as a Three.js Euler in 'XYZ' order (R = Rx·Ry·Rz). */
export function rotationMatrix(rot: QuarterTurns = [0, 0, 0]): Mat3 {
  const [x, y, z] = rot.map(turns) as [number, number, number];
  const cx = COS[x]!, sx = SIN[x]!, cy = COS[y]!, sy = SIN[y]!, cz = COS[z]!, sz = SIN[z]!;
  const Rx: Mat3 = [[1, 0, 0], [0, cx, -sx], [0, sx, cx]];
  const Ry: Mat3 = [[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]];
  const Rz: Mat3 = [[cz, -sz, 0], [sz, cz, 0], [0, 0, 1]];
  return mul(mul(Rx, Ry), Rz);
}

/** Where local axis `col` (0 = length, 1 = thickness, 2 = width) points in the world. */
function columnDir(m: Mat3, col: number): AxisDir {
  for (const axis of [0, 1, 2] as const) {
    const v = m[axis][col]!;
    if (v !== 0) return { axis, sign: v > 0 ? 1 : -1 };
  }
  throw new Error('not a rotation matrix');
}

/** Place a box of the given size so its world bounding box's minimum corner is at `position`. */
export function placePart(dims: PartDims, position: Vec3 = [0, 0, 0], rot: QuarterTurns = [0, 0, 0]): Placement {
  const rotation = rotationMatrix(rot);
  const lengthDir = columnDir(rotation, 0);
  const thicknessDir = columnDir(rotation, 1);
  const widthDir = columnDir(rotation, 2);
  const size: Vec3 = [0, 0, 0];
  // Offset from the local origin to the box's min corner, per world axis.
  const minOffset: Vec3 = [0, 0, 0];
  for (const [d, len] of [
    [lengthDir, dims.length],
    [thicknessDir, dims.thickness],
    [widthDir, dims.width],
  ] as const) {
    size[d.axis] = len;
    minOffset[d.axis] = d.sign > 0 ? 0 : -len;
  }
  const origin: Vec3 = [position[0] - minOffset[0], position[1] - minOffset[1], position[2] - minOffset[2]];
  const box: Box = {
    min: [...position] as Vec3,
    max: [position[0] + size[0], position[1] + size[1], position[2] + size[2]],
  };
  return { dims, rotation, origin, box, lengthDir, thicknessDir, widthDir };
}

/** The six side planes of a placed part. */
export function sidePlanes(p: Placement): SidePlane[] {
  const plane = (side: BoxSide, dir: AxisDir, size: number, far: boolean): SidePlane => ({
    side,
    axis: dir.axis,
    at: p.origin[dir.axis] + (far ? dir.sign * size : 0),
    sign: (far ? dir.sign : -dir.sign) as 1 | -1,
  });
  return [
    plane('endA', p.lengthDir, p.dims.length, false),
    plane('endB', p.lengthDir, p.dims.length, true),
    plane('faceA', p.thicknessDir, p.dims.thickness, false),
    plane('faceB', p.thicknessDir, p.dims.thickness, true),
    plane('edgeA', p.widthDir, p.dims.width, false),
    plane('edgeB', p.widthDir, p.dims.width, true),
  ];
}

/** Distance along the part's length from its end A plane to world coordinate `at` on the length axis. */
export function distanceFromEndA(p: Placement, at: number): number {
  return (at - p.origin[p.lengthDir.axis]) * p.lengthDir.sign;
}

export function boxCenter(b: Box): Vec3 {
  return [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2];
}

/** Round to 1/64" to keep positions free of floating-point noise. */
const tidy = (x: number) => roundTo(x, 1 / 64) + 0;

/**
 * Turn a part a quarter turn about a world axis, keeping its center where it is.
 * Returns the new rotation and position.
 */
export function rotateAboutCenter(
  dims: PartDims,
  position: Vec3,
  rot: QuarterTurns,
  axis: Axis,
  direction: 1 | -1 = 1,
): { rotation: QuarterTurns; position: Vec3 } {
  const before = placePart(dims, position, rot);
  const center = boxCenter(before.box);
  // Compose a world-axis turn on the left, then express the result as XYZ quarter turns.
  const turn: QuarterTurns = [0, 0, 0];
  turn[axis] = direction > 0 ? 1 : 3;
  const target = mul(rotationMatrix(turn), before.rotation);
  const rotation = findTurns(target);
  const after = placePart(dims, [0, 0, 0], rotation);
  const size = [0, 1, 2].map((a) => after.box.max[a]! - after.box.min[a]!);
  return { rotation, position: [0, 1, 2].map((a) => tidy(center[a]! - size[a]! / 2)) as Vec3 };
}

/** Find quarter turns giving this rotation matrix (there are 24; we search all 64 combinations). */
export function findTurns(m: Mat3): QuarterTurns {
  for (let x = 0; x < 4; x++)
    for (let y = 0; y < 4; y++)
      for (let z = 0; z < 4; z++) {
        const r = rotationMatrix([x, y, z]);
        if (r.every((row, i) => row.every((v, j) => v === m[i]![j]))) return [x, y, z];
      }
  throw new Error('not a quarter-turn rotation');
}

/** Overlap of two boxes per axis (negative = gap). */
export function overlapExtents(a: Box, b: Box): { lo: Vec3; hi: Vec3; extent: Vec3 } {
  const lo = [0, 1, 2].map((i) => Math.max(a.min[i]!, b.min[i]!)) as Vec3;
  const hi = [0, 1, 2].map((i) => Math.min(a.max[i]!, b.max[i]!)) as Vec3;
  return { lo, hi, extent: [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]] };
}

/**
 * Snap a moving box to nearby faces of other boxes (and the floor, y = 0).
 * Returns the offset to add to the box's position. Each axis snaps independently, within `tolerance`.
 */
export function snapOffset(moving: Box, others: Box[], tolerance: number): Vec3 {
  const offset: Vec3 = [0, 0, 0];
  for (const axis of [0, 1, 2] as const) {
    const targets: number[] = axis === 1 ? [0] : [];
    for (const o of others) targets.push(o.min[axis], o.max[axis]);
    let best: number | undefined;
    for (const t of targets) {
      for (const edge of [moving.min[axis], moving.max[axis]]) {
        const d = t - edge;
        if (Math.abs(d) <= tolerance && (best === undefined || Math.abs(d) < Math.abs(best))) best = d;
      }
    }
    if (best !== undefined) offset[axis] = best;
  }
  return offset;
}
