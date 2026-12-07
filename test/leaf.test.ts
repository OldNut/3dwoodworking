import { describe, expect, it } from 'vitest';
import { ProjectEditor } from '../src/core/edits.js';
import { canDropLeaf, hingeSetup, swingPoint } from '../src/core/hinges.js';
import { boxCenter } from '../src/core/placement.js';
import { PROJECT_FORMAT, PROJECT_VERSION, type HingeJoint, type Project } from '../src/core/model.js';
import { visiblePlacements } from '../src/core/shapes.js';
import { buildCutList } from '../src/core/cutlist.js';
import { solve } from '../src/core/solve.js';
import { loadProject, serializeProject } from '../src/core/project.js';
import { StockLibrary } from '../src/core/stock.js';

const empty = (): Project => ({ format: PROJECT_FORMAT, version: PROJECT_VERSION, name: 'Test', settings: {}, stock: [], parts: [], joints: [] });

/**
 * A butcher-block top of 1x2 strips on edge (length along x, stacked along z) and a leaf of the same strips beside
 * it at the back, each grouped. The top sits 34-1/2" up on a frame that stops short of its edges.
 */
function island() {
  const e = new ProjectEditor(empty());
  const strip = (id: string, z: number) =>
    e.apply('add_part', { id, name: 'Strip', stock: 's4s-1x2', length: 36, at: [0, 34.5, z], length_along: 'x', thickness_along: 'z' });
  for (let i = 0; i < 8; i++) strip(`top-${i}`, i * 0.75);
  for (let i = 0; i < 4; i++) strip(`leaf-${i}`, 6 + i * 0.75);
  e.apply('add_part', { id: 'apron', name: 'Apron', stock: 's4s-1x4', length: 30, at: [3, 31, 1], length_along: 'x', thickness_along: 'z' });
  e.apply('group_items', { items: ['top-0', 'top-1', 'top-2', 'top-3', 'top-4', 'top-5', 'top-6', 'top-7'], name: 'Top' });
  e.apply('group_items', { items: ['leaf-0', 'leaf-1', 'leaf-2', 'leaf-3'], name: 'Leaf' });
  return e;
}

const library = (p: Project) => new StockLibrary(p.stock);

describe('drop leaf', () => {
  it('is recognised when the leaf sits level beside the top', () => {
    const e = island();
    expect(e.apply('join_parts', { a: 'leaf-0', b: 'top-7', type: 'hinge' })).toMatch(/Added/);
    const j = e.project.joints[0] as HingeJoint;
    expect(j.mounting).toBe('leaf');
    expect(canDropLeaf({ min: [0, 30, 6], max: [36, 31.5, 9] }, { min: [0, 34.5, 5.25], max: [36, 36, 6] })).toBe(false);
    // A gate standing beside a case side, both tops at the same height, isn't a leaf.
    expect(canDropLeaf({ min: [61.75, 0, 7], max: [64, 34.5, 25] }, { min: [61, 4.5, 0], max: [61.75, 34.5, 28] })).toBe(false);
  });

  it('swings the whole leaf down, outside the top, about its underside', () => {
    const e = island();
    e.apply('join_parts', { a: 'leaf-0', b: 'top-7', type: 'hinge' });
    const j = e.project.joints[0] as HingeJoint;
    const h = hingeSetup(e.project, j, visiblePlacements(e.project, library(e.project)))!;
    expect(h.edge).toBe(36);
    expect(h.door.box.min).toEqual([0, 34.5, 6]);
    expect(h.door.box.max).toEqual([36, 36, 9]);
    expect(h.f.pivot[1]).toBe(34.5);
    expect(h.f.pivot[2]).toBe(6);
    // Hanging straight down: below the pivot, just behind the top's back edge.
    const [, y, z] = swingPoint(h.f, boxCenter(h.door.box), 90);
    expect(y).toBeCloseTo(34.5 - 1.5);
    expect(z).toBeCloseTo(6 + 0.75);
    expect(h.p.maxAngle).toBe(90);
  });

  it('has hinges to buy, mortises under both, and no swing problems', () => {
    const e = island();
    e.apply('join_parts', { a: 'leaf-0', b: 'top-7', type: 'hinge' });
    const s = solve(e.project);
    expect(s.issues).toEqual([]);
    expect(buildCutList(s).hardware).toEqual([{ qty: 2, item: 'butt hinge 3"' }]);
    const notes = (id: string) => (s.parts.find((p) => p.part.id === id)?.features ?? []).map((f) => f.label).join();
    expect(notes('leaf-0')).toMatch(/hinge mortise/);
    expect(notes('top-7')).toMatch(/hinge mortise/);
  });

  it('warns when the leaf would hit something on the way down', () => {
    const e = island();
    // An apron right under the back edge of the top.
    e.apply('add_part', { id: 'back', name: 'Back apron', stock: 's4s-1x4', length: 30, at: [3, 31, 6], length_along: 'x', thickness_along: 'z' });
    e.apply('join_parts', { a: 'leaf-0', b: 'top-7', type: 'hinge' });
    expect(solve(e.project).issues.map((i) => i.message).join()).toMatch(/hits Back apron/);
  });
});

describe('gate leg', () => {
  /** A gate of 2x2s beside a leg, both grouped, under a top; the gate should swing out (-x), away from the case. */
  function gate() {
    const e = new ProjectEditor(empty());
    e.apply('add_part', { id: 'leg', name: 'Leg', stock: 'construction-2x2', length: 30, at: [0, 0, 20], length_along: 'y', thickness_along: 'x' });
    e.apply('add_part', { id: 'stile', name: 'Gate stile', stock: 'construction-2x2', length: 24, at: [0, 3, 18.5], length_along: 'y', thickness_along: 'x' });
    e.apply('add_part', { id: 'outer', name: 'Gate outer stile', stock: 'construction-2x2', length: 24, at: [0, 3, 4], length_along: 'y', thickness_along: 'x' });
    e.apply('add_part', { id: 'case', name: 'Case side', stock: 'sheet-ply-3-4', length: 24, width: 20, at: [3, 3, 4], length_along: 'y', thickness_along: 'x' });
    e.apply('group_items', { items: ['stile', 'outer'], name: 'Gate' });
    return e;
  }
  const openTo = (e: ProjectEditor, deg: number) => {
    const h = hingeSetup(e.project, e.project.joints[0] as HingeJoint, visiblePlacements(e.project, library(e.project)))!;
    return swingPoint(h.f, boxCenter(h.door.box), deg);
  };

  it('swings toward the case unless flipped, then out', () => {
    const e = gate();
    e.apply('join_parts', { a: 'stile', b: 'leg', type: 'hinge', options: { kind: 'piano' } });
    expect(openTo(e, 90)[0]).toBeGreaterThan(1.5);
    e.apply('update_joint', { id: e.project.joints[0]!.id, options: { flip: true } });
    expect(openTo(e, 90)[0]).toBeLessThan(0);
    expect(solve(e.project).issues).toEqual([]);
  });

  it('keeps "opens the other way" through saving and loading (and so through the live link)', () => {
    const e = gate();
    e.apply('join_parts', { a: 'stile', b: 'leg', type: 'hinge', options: { kind: 'piano', flip: true } });
    const back = loadProject(JSON.parse(serializeProject(e.project)));
    expect((back.joints[0] as HingeJoint).flip).toBe(true);
  });
});
