// Drawings made from the solved model.

import { boxCenter, freeEdgePoint, hingedEdgeLength, hingeFrame, hingeParams, swingPoint, visiblePlacements } from '../core/index.js';
import type { SolvedProject } from '../core/solve.js';
import { shapeMesh, type ManifoldModule } from '../geometry/solids.js';
import type { Swing } from './sheet.js';
import type { PartMesh } from './views.js';

export * from './views.js';
export * from './sheet.js';

/** Every part's real shape as a mesh in world coordinates. */
export function partMeshes(m: ManifoldModule, solved: SolvedProject): PartMesh[] {
  return [...solved.shapes.values()].map((shape) => ({ id: shape.id, ...shapeMesh(m, shape) }));
}

/** The swing of every hinged door and lid, for the drawing. */
export function swingArcs(solved: SolvedProject): Swing[] {
  const visible = visiblePlacements(solved.project, solved.library);
  const out: Swing[] = [];
  for (const j of solved.project.joints) {
    if (j.type !== 'hinge') continue;
    const door = visible.get(j.door);
    const kase = visible.get(j.case);
    if (!door || !kase) continue;
    const p = hingeParams(j, hingedEdgeLength(j.side, door.dims));
    const f = hingeFrame(j, p, door, kase);
    const start = freeEdgePoint(f, door);
    const steps = Math.max(2, Math.ceil(p.maxAngle / 5));
    const points = Array.from({ length: steps + 1 }, (_, i) => swingPoint(f, start, (p.maxAngle * i) / steps));
    const pivot = [...f.pivot] as typeof start;
    pivot[f.along] = boxCenter(door.box)[f.along];
    out.push({ pivot, axis: f.eA, points });
  }
  return out;
}
