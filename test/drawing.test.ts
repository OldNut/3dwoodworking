import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { parseProject, solve, type PartShape } from '../src/core/index.js';
import { projectView, type PartMesh, type Segment } from '../src/drawing/views.js';
import { loadManifold, shapeMesh, type ManifoldModule } from '../src/geometry/solids.js';

let m: ManifoldModule;
beforeAll(async () => {
  m = await loadManifold();
});

const boxShape = (id: string, min: [number, number, number], max: [number, number, number]): PartShape => ({
  id,
  add: [{ kind: 'box', min, max }],
  subtract: [],
});
const mesh = (s: PartShape): PartMesh => ({ id: s.id, ...shapeMesh(m, s) });
const total = (segs: Segment[], hidden: boolean) =>
  segs.filter((s) => s.hidden === hidden).reduce((sum, s) => sum + Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]), 0);

describe('views', () => {
  it('a single board seen from the front is a plain rectangle, with nothing hidden', () => {
    const v = projectView([mesh(boxShape('a', [0, 0, 0], [10, 2, 1]))], 'front');
    expect(total(v.segments, false)).toBeCloseTo(24, 4);
    expect(total(v.segments, true)).toBeCloseTo(0, 4);
    expect(v.min).toEqual([0, 0]);
    expect(v.max).toEqual([10, 2]);
  });

  it('a board behind another shows its hidden part dashed', () => {
    const front = boxShape('f', [0, 0, 5], [10, 10, 6]);
    const back = boxShape('b', [5, 2, 0], [20, 4, 1]); // half behind the front board
    const v = projectView([mesh(front), mesh(back)], 'front');
    // Front: 40 around. Back board: top and bottom edges 10 visible each + right end 2; 5 hidden each + left end 2.
    expect(total(v.segments, false)).toBeCloseTo(40 + 10 + 10 + 2, 3);
    expect(total(v.segments, true)).toBeCloseTo(5 + 5 + 2, 3);
  });

  it('the side table shows its mortises and tenons as hidden lines', () => {
    const p = parseProject(readFileSync(new URL('../fixtures/side-table.json', import.meta.url), 'utf8'));
    const solved = solve(p);
    const meshes = [...solved.shapes.values()].map(mesh);
    const v = projectView(meshes, 'front');
    expect(v.max[0] - v.min[0]).toBeCloseTo(18, 4); // the top
    expect(v.max[1] - v.min[1]).toBeCloseTo(24, 4);
    expect(total(v.segments, true)).toBeGreaterThan(0);
    // Every segment lies inside the view.
    for (const s of v.segments) {
      for (const pt of [s.a, s.b]) {
        expect(pt[0]).toBeGreaterThanOrEqual(v.min[0] - 1e-6);
        expect(pt[0]).toBeLessThanOrEqual(v.max[0] + 1e-6);
      }
    }
  });
});
