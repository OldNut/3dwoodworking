// Orthographic and isometric views of solid part meshes, with hidden lines worked out.
// Pure math on triangle meshes: no Three.js, no DOM.

export type Vec3 = [number, number, number];
export type Vec2 = [number, number];

/** A part's solid as triangles, in world coordinates (inches, Y up). */
export interface PartMesh {
  id: string;
  positions: ArrayLike<number>;
  indices: ArrayLike<number>;
}

/** Third-angle projection: front from +Z, right side from +X, top from +Y; iso from (+X, +Y, +Z). */
export type ViewName = 'front' | 'right' | 'top' | 'iso';

interface ViewAxes {
  /** Paper right. */
  u: Vec3;
  /** Paper up. */
  v: Vec3;
  /** Toward the viewer. */
  w: Vec3;
}

const S2 = Math.SQRT2;
const S3 = Math.sqrt(3);
const S6 = Math.sqrt(6);

export const VIEW_AXES: Record<ViewName, ViewAxes> = {
  front: { u: [1, 0, 0], v: [0, 1, 0], w: [0, 0, 1] },
  right: { u: [0, 0, -1], v: [0, 1, 0], w: [1, 0, 0] },
  top: { u: [1, 0, 0], v: [0, 0, -1], w: [0, 1, 0] },
  iso: { u: [1 / S2, 0, -1 / S2], v: [-1 / S6, 2 / S6, -1 / S6], w: [1 / S3, 1 / S3, 1 / S3] },
};

export interface Segment {
  a: Vec2;
  b: Vec2;
  hidden: boolean;
}

export interface View {
  name: ViewName;
  segments: Segment[];
  /** Extent of the view in its own (u, v) coordinates. */
  min: Vec2;
  max: Vec2;
}

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

function vertex(m: PartMesh, i: number): Vec3 {
  return [m.positions[i * 3]!, m.positions[i * 3 + 1]!, m.positions[i * 3 + 2]!];
}

function normal(a: Vec3, b: Vec3, c: Vec3): Vec3 {
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
  const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  const n: Vec3 = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
  const len = Math.hypot(n[0], n[1], n[2]);
  return len > 0 ? [n[0] / len, n[1] / len, n[2] / len] : [0, 0, 0];
}

interface MeshEdge {
  a: Vec3;
  b: Vec3;
  n0: Vec3;
  /** Missing on an open edge. */
  n1?: Vec3;
}

/** Facets of a round hole meet at less than this; real corners of the wood are sharper. */
const SHARP = Math.cos((20 * Math.PI) / 180);

/** Every edge between two triangles that aren't in the same plane (seams inside a flat face are left out). */
export function meshEdges(m: PartMesh): MeshEdge[] {
  const triCount = m.indices.length / 3;
  const normals: Vec3[] = [];
  for (let t = 0; t < triCount; t++) {
    normals.push(normal(vertex(m, m.indices[t * 3]!), vertex(m, m.indices[t * 3 + 1]!), vertex(m, m.indices[t * 3 + 2]!)));
  }
  const edges = new Map<string, { i: number; j: number; tris: number[] }>();
  for (let t = 0; t < triCount; t++) {
    for (let k = 0; k < 3; k++) {
      const i = m.indices[t * 3 + k]!;
      const j = m.indices[t * 3 + ((k + 1) % 3)]!;
      const key = i < j ? `${i},${j}` : `${j},${i}`;
      const e = edges.get(key);
      if (e) e.tris.push(t);
      else edges.set(key, { i, j, tris: [t] });
    }
  }
  const out: MeshEdge[] = [];
  for (const e of edges.values()) {
    const [t0, t1] = e.tris;
    const n0 = normals[t0!]!;
    const n1 = t1 === undefined ? undefined : normals[t1]!;
    if (n1 && dot(n0, n1) >= 0.9999) continue;
    out.push({ a: vertex(m, e.i), b: vertex(m, e.j), n0, ...(n1 ? { n1 } : {}) });
  }
  return out;
}

/**
 * The edges worth drawing in a view looking along `w`: real corners of the wood, plus the outline of round
 * holes as seen from this side (not every facet of them).
 */
export function featureEdges(m: PartMesh, w?: Vec3): Array<[Vec3, Vec3]> {
  return meshEdges(m)
    .filter((e) => {
      if (!e.n1 || dot(e.n0, e.n1) < SHARP) return true;
      if (!w) return false;
      return Math.sign(dot(e.n0, w)) !== Math.sign(dot(e.n1, w)); // silhouette
    })
    .map((e) => [e.a, e.b]);
}

// ---- Occlusion ------------------------------------------------------------------

interface Tri {
  // Projected corners and their depth toward the viewer.
  x0: number; y0: number; z0: number;
  x1: number; y1: number; z1: number;
  x2: number; y2: number; z2: number;
  area: number;
}

/** Triangles bucketed on a 2D grid, so a point only checks the few triangles near it. */
class Occluders {
  private cells = new Map<number, Tri[]>();
  private size: number;

  constructor(tris: Tri[], size: number) {
    this.size = size;
    for (const t of tris) {
      const x0 = Math.floor(Math.min(t.x0, t.x1, t.x2) / size);
      const x1 = Math.floor(Math.max(t.x0, t.x1, t.x2) / size);
      const y0 = Math.floor(Math.min(t.y0, t.y1, t.y2) / size);
      const y1 = Math.floor(Math.max(t.y0, t.y1, t.y2) / size);
      for (let x = x0; x <= x1; x++) {
        for (let y = y0; y <= y1; y++) {
          const key = x * 100003 + y;
          const list = this.cells.get(key);
          if (list) list.push(t);
          else this.cells.set(key, [t]);
        }
      }
    }
  }

  /** True when some face is in front of the point (x, y) at depth z. */
  covers(x: number, y: number, z: number): boolean {
    const key = Math.floor(x / this.size) * 100003 + Math.floor(y / this.size);
    const list = this.cells.get(key);
    if (!list) return false;
    const tol = 1e-6;
    for (const t of list) {
      // Barycentric coordinates; points on a triangle's border count as inside, so the seam
      // between the two triangles of a face never lets a hidden line show through.
      const l0 = ((t.x1 - x) * (t.y2 - y) - (t.x2 - x) * (t.y1 - y)) / t.area;
      if (l0 < -tol) continue;
      const l1 = ((t.x2 - x) * (t.y0 - y) - (t.x0 - x) * (t.y2 - y)) / t.area;
      if (l1 < -tol) continue;
      const l2 = 1 - l0 - l1;
      if (l2 < -tol) continue;
      const depth = l0 * t.z0 + l1 * t.z1 + l2 * t.z2;
      if (depth > z + 1e-4) return true;
    }
    return false;
  }
}

/** Sample spacing along an edge (inches), and how finely a visible/hidden change is pinned down. */
const STEP = 1 / 8;
const REFINE = 12;

// ---- Joining collinear pieces ---------------------------------------------------

interface Line {
  d: Vec2;
  pieces: Array<{ s0: number; s1: number; hidden: boolean }>;
  c: number;
}

/**
 * Join pieces that lie on the same line, and drop hidden pieces that sit under a visible one,
 * so a drawing has one clean line where several mesh edges overlap.
 */
function mergeCollinear(segments: Segment[]): Segment[] {
  const lines = new Map<string, Line>();
  for (const s of segments) {
    let dx = s.b[0] - s.a[0];
    let dy = s.b[1] - s.a[1];
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) continue;
    dx /= len;
    dy /= len;
    if (dx < -1e-9 || (Math.abs(dx) <= 1e-9 && dy < 0)) {
      dx = -dx;
      dy = -dy;
    }
    const c = dx * s.a[1] - dy * s.a[0];
    const key = `${Math.round(Math.atan2(dy, dx) * 1e5)}|${Math.round(c * 1e4)}`;
    let line = lines.get(key);
    if (!line) lines.set(key, (line = { d: [dx, dy], c, pieces: [] }));
    const sa = dx * s.a[0] + dy * s.a[1];
    const sb = dx * s.b[0] + dy * s.b[1];
    line.pieces.push({ s0: Math.min(sa, sb), s1: Math.max(sa, sb), hidden: s.hidden });
  }

  const out: Segment[] = [];
  const at = (line: Line, s: number): Vec2 => [line.d[0] * s - line.d[1] * line.c, line.d[1] * s + line.d[0] * line.c];
  const join = (pieces: Array<{ s0: number; s1: number }>) => {
    const sorted = [...pieces].sort((p, q) => p.s0 - q.s0);
    const merged: Array<{ s0: number; s1: number }> = [];
    for (const p of sorted) {
      const last = merged[merged.length - 1];
      if (last && p.s0 <= last.s1 + 1e-5) last.s1 = Math.max(last.s1, p.s1);
      else merged.push({ ...p });
    }
    return merged;
  };
  for (const line of lines.values()) {
    const visible = join(line.pieces.filter((p) => !p.hidden));
    for (const p of visible) out.push({ a: at(line, p.s0), b: at(line, p.s1), hidden: false });
    for (const p of join(line.pieces.filter((q) => q.hidden))) {
      // Subtract the visible runs from the hidden one.
      let start = p.s0;
      for (const v of visible) {
        if (v.s1 <= start || v.s0 >= p.s1) continue;
        if (v.s0 - start > 1 / 64) out.push({ a: at(line, start), b: at(line, v.s0), hidden: true });
        start = Math.max(start, v.s1);
      }
      if (p.s1 - start > 1 / 64) out.push({ a: at(line, start), b: at(line, p.s1), hidden: true });
    }
  }
  return out;
}

// ---- Projection -----------------------------------------------------------------

/** Project the parts into one view, with each edge split into visible and hidden pieces. */
export function projectView(meshes: PartMesh[], name: ViewName): View {
  const { u, v, w } = VIEW_AXES[name];
  const project = (p: Vec3): Vec3 => [dot(p, u), dot(p, v), dot(p, w)];

  const tris: Tri[] = [];
  const min: Vec2 = [Infinity, Infinity];
  const max: Vec2 = [-Infinity, -Infinity];
  for (const m of meshes) {
    for (let t = 0; t < m.indices.length / 3; t++) {
      const [x0, y0, z0] = project(vertex(m, m.indices[t * 3]!));
      const [x1, y1, z1] = project(vertex(m, m.indices[t * 3 + 1]!));
      const [x2, y2, z2] = project(vertex(m, m.indices[t * 3 + 2]!));
      for (const [x, y] of [[x0, y0], [x1, y1], [x2, y2]] as const) {
        min[0] = Math.min(min[0], x);
        min[1] = Math.min(min[1], y);
        max[0] = Math.max(max[0], x);
        max[1] = Math.max(max[1], y);
      }
      const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
      if (Math.abs(area) < 1e-9) continue; // seen edge-on: hides nothing
      tris.push({ x0, y0, z0, x1, y1, z1, x2, y2, z2, area });
    }
  }
  const occluders = new Occluders(tris, 2);

  const segments: Segment[] = [];
  for (const m of meshes) {
    for (const [p0, p1] of featureEdges(m, w)) {
      const a = project(p0);
      const b = project(p1);
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (len < 1e-6) continue; // points straight at the viewer
      const at = (t: number): Vec3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
      const hiddenAt = (t: number) => {
        const p = at(t);
        return occluders.covers(p[0], p[1], p[2]);
      };
      const n = Math.max(2, Math.ceil(len / STEP));
      const samples = Array.from({ length: n }, (_, i) => hiddenAt((i + 0.5) / n));
      let start = 0;
      for (let i = 1; i <= n; i++) {
        if (i < n && samples[i] === samples[i - 1]) continue;
        let end = 1;
        if (i < n) {
          // Pin down where it changes between sample i-1 and i.
          let lo = (i - 0.5) / n;
          let hi = (i + 0.5) / n;
          for (let r = 0; r < REFINE; r++) {
            const mid = (lo + hi) / 2;
            if (hiddenAt(mid) === samples[i - 1]) lo = mid;
            else hi = mid;
          }
          end = (lo + hi) / 2;
        }
        const pa = at(start);
        const pb = at(end);
        segments.push({ a: [pa[0], pa[1]], b: [pb[0], pb[1]], hidden: samples[i - 1]! });
        start = end;
      }
    }
  }
  if (!Number.isFinite(min[0])) return { name, segments: [], min: [0, 0], max: [0, 0] };
  return { name, segments: mergeCollinear(segments), min, max };
}
