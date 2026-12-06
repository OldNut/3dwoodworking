import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  jointParts,
  parseProject,
  partGeometry,
  placePart,
  rotateAboutCenter,
  rotationMatrix,
  sidePlanes,
  snapOffset,
  StockLibrary,
  suggestJoints,
  type Joint,
  type JointDraft,
  type PartGeometry,
} from '../src/core/index.js';

const dims = { length: 20, thickness: 0.75, width: 2.5 };

describe('placement', () => {
  it('quarter turn about Z stands a board on end', () => {
    expect(rotationMatrix([0, 0, 1])).toEqual([
      [0, -1, 0],
      [1, 0, 0],
      [0, 0, 1],
    ]);
    const p = placePart(dims, [5, 0, 0], [0, 0, 1]);
    expect(p.box).toEqual({ min: [5, 0, 0], max: [5.75, 20, 2.5] });
    expect(p.lengthDir).toEqual({ axis: 1, sign: 1 });
  });

  it('finds end and edge planes', () => {
    const planes = sidePlanes(placePart(dims, [1, 2, 3]));
    expect(planes.find((s) => s.side === 'endA')).toEqual({ side: 'endA', axis: 0, at: 1, sign: -1 });
    expect(planes.find((s) => s.side === 'endB')).toEqual({ side: 'endB', axis: 0, at: 21, sign: 1 });
    expect(planes.find((s) => s.side === 'edgeB')).toEqual({ side: 'edgeB', axis: 2, at: 5.5, sign: 1 });
  });

  it('rotating keeps the center, and four turns get back to the start', () => {
    let state = { rotation: [0, 0, 0] as [number, number, number], position: [0, 0, 0] as [number, number, number] };
    state = rotateAboutCenter(dims, state.position, state.rotation, 1);
    expect(placePart(dims, state.position, state.rotation).box).toEqual({
      min: [8.75, 0, -8.75],
      max: [11.25, 0.75, 11.25],
    });
    for (let i = 0; i < 3; i++) state = rotateAboutCenter(dims, state.position, state.rotation, 1);
    expect(state).toEqual({ rotation: [0, 0, 0], position: [0, 0, 0] });
  });

  it('snaps to nearby faces and the floor', () => {
    const moving = { min: [10.2, 0.3, 0] as [number, number, number], max: [12, 2, 5] as [number, number, number] };
    const other = { min: [0, 0, 0] as [number, number, number], max: [10, 30, 1.5] as [number, number, number] };
    const off = snapOffset(moving, [other], 0.5);
    expect(off[0]).toBeCloseTo(-0.2);
    expect(off[1]).toBeCloseTo(-0.3);
    expect(off[2]).toBeCloseTo(0); // 5 → nothing near; 0 already on 0
  });
});

function geometries(file: string): Map<string, PartGeometry> {
  const project = parseProject(readFileSync(new URL(`../fixtures/${file}`, import.meta.url), 'utf8'));
  const lib = new StockLibrary(project.stock);
  return new Map(project.parts.map((p) => [p.id, partGeometry(p, lib.get(p.stock)!)!]));
}

/** The fields that say where a joint goes (not its sizes). */
function where(j: Joint | JointDraft) {
  switch (j.type) {
    case 'butt':
    case 'mortise-tenon':
    case 'dado':
    case 'half-lap-t':
      return { type: j.type, part: j.part, end: j.end, host: j.host };
    case 'groove':
      return { type: j.type, panel: j.panel, side: j.side, host: j.host };
    case 'half-lap-cross':
    case 'other':
      return { type: j.type, a: j.a.part, b: j.b.part };
    case 'hinge':
      return { type: j.type, door: j.door, side: j.side, case: j.case };
    default:
      return { type: j.type, a: j.a, b: j.b, ...('rabbeted' in j ? { rabbeted: j.rabbeted } : {}) };
  }
}

describe.each(['side-table.json', 'bookcase.json'])('joint suggestions for %s', (file) => {
  const geo = geometries(file);
  const project = parseProject(readFileSync(new URL(`../fixtures/${file}`, import.meta.url), 'utf8'));

  it.each(project.joints.map((j) => [j.id, j] as const))('suggests %s from where the parts sit', (_, joint) => {
    const [a, b] = jointParts(joint).map((id) => geo.get(id)!);
    const found = [...suggestJoints(a!, b!).suggestions, ...suggestJoints(b!, a!).suggestions].map((s) => where(s.joint));
    expect(found).toContainEqual(where(joint));
  });
});

describe('suggestJoints', () => {
  const geo = geometries('side-table.json');

  it('describes T joints and which face they go into', () => {
    const c = suggestJoints(geo.get('apron-f')!, geo.get('leg-fl')!);
    expect(c.description).toBe("Front apron's end A meets the face of Leg.");
    expect(c.suggestions[1]!.joint).toEqual({ type: 'mortise-tenon', part: 'apron-f', end: 'endA', host: 'leg-fl', into: 'face' });
  });

  it('says when parts are apart', () => {
    expect(suggestJoints(geo.get('leg-fl')!, geo.get('leg-br')!).relation).toBe('apart');
  });

  it('suggests corner joints for an L and a cross lap for an X', () => {
    const at = (position: [number, number, number], rotation: [number, number, number] = [0, 0, 0]): PartGeometry => ({
      id: position.join(),
      name: 'Rail',
      placement: placePart({ length: 20, thickness: 0.75, width: 2.5 }, position, rotation),
    });
    const flat = at([0, 0, 0]);
    // Second rail along Z, also flat, sharing the corner square at x 0..2.5, z 0..2.5.
    const corner = at([0, 0, 0], [0, 3, 0]);
    expect(suggestJoints(flat, corner).suggestions.map((s) => s.label)).toContain('Miter');
    const cross = at([8, 0, -8], [0, 3, 0]);
    expect(suggestJoints(flat, cross).suggestions.map((s) => s.label)).toEqual(['Half-lap (cross)', 'Other']);
  });
});
