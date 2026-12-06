// Turn part shapes (boxes and prisms) into solid meshes with manifold-3d.
// Shared by the 3D view and the tests; has no Three.js dependency.

import Module from 'manifold-3d';
import type { PartShape, Solid } from '../core/shapes.js';
import type { Vec3 } from '../core/model.js';

export type ManifoldModule = Awaited<ReturnType<typeof Module>>;
type Manifold = InstanceType<ManifoldModule['Manifold']>;

let loading: Promise<ManifoldModule> | undefined;

/** Load the manifold-3d WebAssembly module once. `locateFile` lets a bundler say where the .wasm file is. */
export function loadManifold(options?: { locateFile?: () => string }): Promise<ManifoldModule> {
  loading ??= Module(options as never).then((m) => {
    m.setup();
    return m;
  });
  return loading;
}

function solidToManifold(m: ManifoldModule, s: Solid): Manifold {
  if (s.kind === 'box') {
    const size: Vec3 = [s.max[0] - s.min[0], s.max[1] - s.min[1], s.max[2] - s.min[2]];
    return m.Manifold.cube(size).translate(s.min);
  }
  if (s.kind === 'cylinder') {
    const h = Math.abs(s.h1 - s.h0);
    let c = m.Manifold.cylinder(h, s.radius, s.radius, 48);
    // Built along Z from 0 to h; turn it onto the axis.
    if (s.axis === 0) c = c.rotate([0, 90, 0]);
    else if (s.axis === 1) c = c.rotate([-90, 0, 0]);
    const at: Vec3 = [...s.center] as Vec3;
    at[s.axis] = Math.min(s.h0, s.h1);
    return c.translate(at);
  }
  const points: Vec3[] = [];
  for (const [a, b] of s.tri) {
    for (const w of [s.w0, s.w1]) {
      const p: Vec3 = [0, 0, 0];
      p[s.u] = a;
      p[s.v] = b;
      p[s.w] = w;
      points.push(p);
    }
  }
  return m.Manifold.hull(points);
}

/** Build the part's solid. The caller must call .delete() on the result. */
export function shapeToManifold(m: ManifoldModule, shape: PartShape): Manifold {
  const adds = shape.add.map((s) => solidToManifold(m, s));
  let result = adds.length === 1 ? adds[0]! : m.Manifold.union(adds);
  if (adds.length > 1) adds.forEach((a) => a.delete());
  if (shape.subtract.length) {
    const subs = shape.subtract.map((s) => solidToManifold(m, s));
    const cut = m.Manifold.union(subs);
    const next = result.subtract(cut);
    subs.forEach((s) => s.delete());
    cut.delete();
    result.delete();
    result = next;
  }
  return result;
}

export interface MeshData {
  /** x, y, z per vertex. */
  positions: Float32Array;
  /** Three vertex indices per triangle. */
  indices: Uint32Array;
  volume: number;
}

/** The part as a triangle mesh, shifted so `origin` is at (0, 0, 0). */
export function shapeMesh(m: ManifoldModule, shape: PartShape, origin: Vec3 = [0, 0, 0]): MeshData {
  const solid = shapeToManifold(m, shape);
  const mesh = solid.getMesh();
  const volume = solid.volume();
  solid.delete();
  const n = mesh.numProp;
  const count = mesh.vertProperties.length / n;
  const positions = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    positions[i * 3] = mesh.vertProperties[i * n]! - origin[0];
    positions[i * 3 + 1] = mesh.vertProperties[i * n + 1]! - origin[1];
    positions[i * 3 + 2] = mesh.vertProperties[i * n + 2]! - origin[2];
  }
  return { positions, indices: new Uint32Array(mesh.triVerts), volume };
}
