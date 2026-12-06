// Drawings made from the solved model.

import type { SolvedProject } from '../core/solve.js';
import { shapeMesh, type ManifoldModule } from '../geometry/solids.js';
import type { PartMesh } from './views.js';

export * from './views.js';
export * from './sheet.js';

/** Every part's real shape as a mesh in world coordinates. */
export function partMeshes(m: ManifoldModule, solved: SolvedProject): PartMesh[] {
  return [...solved.shapes.values()].map((shape) => ({ id: shape.id, ...shapeMesh(m, shape) }));
}
