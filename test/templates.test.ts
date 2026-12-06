import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  box,
  BOX_DEFAULTS,
  buildCutList,
  loadProject,
  parseProject,
  serializeProject,
  solve,
  tableBase,
  TABLE_BASE_DEFAULTS,
  TemplateError,
  type BoxCorner,
  type Project,
} from '../src/core/index.js';
import { loadManifold, shapeMesh, type ManifoldModule } from '../src/geometry/solids.js';

let m: ManifoldModule;
beforeAll(async () => {
  m = await loadManifold();
});

const cutSizes = (p: Project) =>
  Object.fromEntries(solve(p).parts.map((s) => [s.part.id, [s.thickness, s.cutWidth, s.cutLength]]));

function expectClean(p: Project) {
  const solved = solve(p);
  expect(solved.issues).toEqual([]);
  // Survives a save and load.
  expect(loadProject(JSON.parse(serializeProject(p)))).toEqual(p);
  // Every part builds a solid.
  for (const shape of solved.shapes.values()) expect(shapeMesh(m, shape).volume).toBeGreaterThan(0);
  return solved;
}

describe('table base template', () => {
  it('rebuilds the side table fixture with the default sizes', () => {
    const p = tableBase(TABLE_BASE_DEFAULTS);
    expectClean(p);
    const fixture = parseProject(readFileSync(new URL('../fixtures/side-table.json', import.meta.url), 'utf8'));
    const want = cutSizes(fixture);
    const got = cutSizes(p);
    for (const id of ['leg-fl', 'apron-f', 'apron-l']) expect(got[id]).toEqual(want[id]);
    // Two 1x10 boards ripped to 8" for a 16" deep top.
    expect(p.parts.filter((x) => x.name === 'Top board').map((x) => x.width)).toEqual([8, 8]);
  });

  it('keeps tenons from meeting inside the legs', () => {
    const p = tableBase({ ...TABLE_BASE_DEFAULTS, width: 30, depth: 20, height: 29 });
    expectClean(p);
    const tenons = p.joints.map((j) => (j.type === 'mortise-tenon' ? j.tenonLength : undefined));
    expect(new Set(tenons)).toEqual(new Set([0.75]));
  });

  it('makes a 4x4-leg table with butt joints and a plywood top', () => {
    const p = tableBase({
      ...TABLE_BASE_DEFAULTS,
      width: 48,
      depth: 30,
      height: 30,
      legStock: 'construction-4x4',
      apronStock: 's4s-1x4',
      joint: 'butt',
      top: { stock: 'sheet-ply-3-4', overhang: 2 },
    });
    const solved = expectClean(p);
    expect(p.parts.find((x) => x.id === 'top')!.width).toBe(30);
    const notes = buildCutList(solved).sections.flatMap((s) => s.rows.flatMap((r) => r.notes));
    expect(notes.some((n) => n.includes('pocket screws'))).toBe(true);
  });

  it('refuses sizes that cannot work', () => {
    expect(() => tableBase({ ...TABLE_BASE_DEFAULTS, width: 4 })).toThrow(TemplateError);
    expect(() => tableBase({ ...TABLE_BASE_DEFAULTS, legStock: 'nope' })).toThrow(TemplateError);
  });
});

describe('box template', () => {
  it.each<BoxCorner>(['butt-corner', 'rabbet', 'miter'])('builds a clean box with %s corners', (corner) => {
    const p = box({ ...BOX_DEFAULTS, corner });
    expectClean(p);
  });

  it('sizes the sides for the corner joint and the bottom for its grooves', () => {
    const sizes = cutSizes(box({ ...BOX_DEFAULTS, corner: 'butt-corner' }));
    expect(sizes['front']![2]).toBe(12);
    expect(sizes['side-l']![2]).toBe(8 - 2 * 0.75); // captured between front and back
    // Bottom: inside size plus (1/4" groove − 1/16" clearance) on each side.
    expect(sizes['bottom']![2]).toBeCloseTo(10.5 + 2 * (0.25 - 1 / 16), 6);
  });

  it('rips boards to a lower height and refuses a taller one', () => {
    expect(box({ ...BOX_DEFAULTS, height: 3 }).parts[0]!.width).toBe(3);
    expect(box(BOX_DEFAULTS).parts[0]!.width).toBeUndefined();
    expect(() => box({ ...BOX_DEFAULTS, height: 5 })).toThrow(TemplateError);
  });
});
