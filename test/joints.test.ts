import { describe, expect, it } from 'vitest';
import { loadProject, solve, type Part } from '../src/core/index.js';

/** Solve a tiny project and return cut sizes by part id, plus issues. */
type TestPart = Omit<Partial<Part>, 'length' | 'width'> & { id: string; stock: string; length: number | string; width?: number | string };

function run(parts: TestPart[], joints: unknown[]) {
  const project = loadProject({
    format: 'woodcad-project',
    version: 1,
    name: 'test',
    parts: parts.map((p) => ({ name: p.id, ...p })),
    joints,
  });
  const solved = solve(project);
  const cut = Object.fromEntries(solved.parts.map((p) => [p.part.id, { length: p.cutLength, width: p.cutWidth }]));
  const features = Object.fromEntries(solved.parts.map((p) => [p.part.id, p.features.map((x) => x.label)]));
  return { cut, features, issues: solved.issues, joints: solved.joints };
}

const leg = { id: 'leg', stock: 'construction-2x2', length: 28 };
const apron = { id: 'apron', stock: 's4s-1x3', length: 20 };

describe('mortise & tenon', () => {
  it('adds the tenon to the cut length using the default rules', () => {
    const r = run([leg, apron], [{ id: 'j', type: 'mortise-tenon', part: 'apron', end: 'endA', host: 'leg' }]);
    // 3/4 apron → 1/4 tenon; 1-1/2 leg → 2/3 = 1" tenon; 1/4 shoulders → 2" wide
    expect(r.cut.apron!.length).toBe(21);
    expect(r.joints.get('j')!.params).toMatchObject({ tenonThickness: 0.25, tenonLength: 1, tenonWidth: 2, mortiseDepth: 1.0625 });
    expect(r.features.leg).toEqual(['mortise 1/4" × 2" × 1-1/16" deep']);
    expect(r.issues).toEqual([]);
  });

  it('caps the default tenon at 1-1/4" in a 4x4', () => {
    const post = { id: 'leg', stock: 'construction-4x4', length: 30 };
    const r = run([post, apron], [{ id: 'j', type: 'mortise-tenon', part: 'apron', end: 'endB', host: 'leg' }]);
    expect(r.cut.apron!.length).toBe(21.25);
  });

  it('snaps tenon thickness to a chisel size (2x stock → 1/2")', () => {
    const rail = { id: 'apron', stock: 'construction-2x4', length: 20 };
    const post = { id: 'leg', stock: 'construction-4x4', length: 30 };
    const r = run([post, rail], [{ id: 'j', type: 'mortise-tenon', part: 'apron', end: 'endA', host: 'leg' }]);
    expect(r.joints.get('j')!.params.tenonThickness).toBe(0.5);
  });

  it('through tenon goes all the way through plus any proud amount', () => {
    const r = run([leg, apron], [
      { id: 'j', type: 'mortise-tenon', part: 'apron', end: 'endA', host: 'leg', through: true, proud: '1/8' },
    ]);
    expect(r.cut.apron!.length).toBe(20 + 1.5 + 0.125);
  });

  it('uses the host width when going into its edge', () => {
    const host = { id: 'leg', stock: 'construction-2x4', length: 30 };
    const r = run([host, apron], [{ id: 'j', type: 'mortise-tenon', part: 'apron', end: 'endA', host: 'leg', into: 'edge' }]);
    expect(r.cut.apron!.length).toBe(21.25); // 2/3 × 3-1/2 capped at 1-1/4
  });

  it('warns when a blind mortise would break through', () => {
    const r = run([leg, apron], [{ id: 'j', type: 'mortise-tenon', part: 'apron', end: 'endA', host: 'leg', tenonLength: '1-1/2' }]);
    expect(r.issues.map((i) => i.message).join()).toMatch(/breaks through/);
  });
});

describe('butt', () => {
  it('T butt leaves length alone', () => {
    const r = run([leg, apron], [{ id: 'j', type: 'butt', part: 'apron', end: 'endA', host: 'leg', fastener: 'pocket screws' }]);
    expect(r.cut.apron!.length).toBe(20);
    expect(r.features.apron).toEqual(['butt joint, pocket screws']);
  });

  it('corner butt shortens the captured part by the overlapping thickness', () => {
    const r = run(
      [
        { id: 'front', stock: 's4s-1x6', length: 12 },
        { id: 'side', stock: 's4s-1x6', length: 8 },
      ],
      [{ id: 'j', type: 'butt-corner', a: { part: 'front', end: 'endA' }, b: { part: 'side', end: 'endA' }, overlap: 'a' }],
    );
    expect(r.cut.front!.length).toBe(12);
    expect(r.cut.side!.length).toBe(7.25);
  });
});

describe('dado and rabbet', () => {
  const side = { id: 'side', stock: 'sheet-ply-3-4', length: 30, width: 10 };
  const shelf = { id: 'shelf', stock: 'sheet-ply-3-4', length: 20, width: 10 };

  it('dado adds 1/4" in 23/32 plywood and is as wide as the shelf', () => {
    const r = run([side, shelf], [{ id: 'j', type: 'dado', part: 'shelf', end: 'endA', host: 'side', at: 12 }]);
    expect(r.cut.shelf!.length).toBe(20.25);
    expect(r.features.side).toEqual(['dado 23/32" wide × 1/4" deep at 12" from end A']);
  });

  it('rabbet shortens the captured part by what is left of the rabbeted part', () => {
    const r = run([side, shelf], [
      { id: 'j', type: 'rabbet', a: { part: 'side', end: 'endB' }, b: { part: 'shelf', end: 'endA' }, rabbeted: 'a' },
    ]);
    // 23/32 − 3/8 = 11/32
    expect(r.cut.shelf!.length).toBeCloseTo(20 - 11 / 32, 9);
    expect(r.cut.side!.length).toBe(30);
  });
});

describe('miter and half-laps', () => {
  const top = { id: 'top', stock: 's4s-1x3', length: 16 };
  const stile = { id: 'stile', stock: 's4s-1x3', length: 20 };

  it('miter leaves outside dimensions as the cut length', () => {
    const r = run([top, stile], [{ id: 'j', type: 'miter', a: { part: 'top', end: 'endA' }, b: { part: 'stile', end: 'endA' } }]);
    expect(r.cut).toMatchObject({ top: { length: 16 }, stile: { length: 20 } });
    expect(r.features.top).toEqual(['miter 45°']);
    expect(r.issues).toEqual([]);
  });

  it('miter warns when widths differ', () => {
    const wide = { id: 'stile', stock: 's4s-1x4', length: 20 };
    const r = run([top, wide], [{ id: 'j', type: 'miter', a: { part: 'top', end: 'endA' }, b: { part: 'stile', end: 'endA' } }]);
    expect(r.issues[0]!.message).toMatch(/different widths/);
  });

  it('corner half-lap: no length change, laps sized to the other part', () => {
    const r = run([top, { id: 'stile', stock: 's4s-1x4', length: 20 }], [
      { id: 'j', type: 'half-lap-corner', a: { part: 'top', end: 'endA' }, b: { part: 'stile', end: 'endA' } },
    ]);
    expect(r.cut.top!.length).toBe(16);
    expect(r.features.top).toEqual(['half-lap 3-1/2" long × 3/8" deep']);
    expect(r.features.stile).toEqual(['half-lap 2-1/2" long × 3/8" deep']);
  });

  it('T half-lap: visible length already runs across the host, so no change', () => {
    const r = run([top, stile], [{ id: 'j', type: 'half-lap-t', part: 'top', end: 'endB', host: 'stile', at: 10 }]);
    expect(r.cut.top!.length).toBe(16);
    expect(r.features.top).toEqual(['half-lap 2-1/2" long × 3/8" deep']);
    expect(r.features.stile).toEqual(['half-lap notch 2-1/2" wide × 3/8" deep at 10" from end A']);
  });

  it('cross half-lap notches both parts without changing length', () => {
    const r = run([top, stile], [{ id: 'j', type: 'half-lap-cross', a: { part: 'top' }, b: { part: 'stile' } }]);
    expect(r.cut).toMatchObject({ top: { length: 16 }, stile: { length: 20 } });
    expect(r.features.top).toEqual(['half-lap notch 2-1/2" wide × 3/8" deep']);
  });
});

describe('groove', () => {
  it('panel grows by depth minus clearance; groove sized to the panel', () => {
    const r = run(
      [
        { id: 'side', stock: 's4s-1x4', length: 10 },
        { id: 'bottom', stock: 'sheet-ply-1-4', length: 10, width: 6 },
      ],
      [
        { id: 'g1', type: 'groove', panel: 'bottom', side: 'endA', host: 'side' },
        { id: 'g2', type: 'groove', panel: 'bottom', side: 'edgeA', host: 'side' },
      ],
    );
    expect(r.cut.bottom).toEqual({ length: 10.1875, width: 6.1875 });
    expect(r.features.side).toEqual([
      'groove 1/4" wide × 1/4" deep, 1/4" from edge',
      'groove 1/4" wide × 1/4" deep, 1/4" from edge',
    ]);
  });
});

describe('problems', () => {
  it('reports two joints on the same end', () => {
    const r = run([leg, apron, { ...leg, id: 'leg2' }], [
      { id: 'j1', type: 'mortise-tenon', part: 'apron', end: 'endA', host: 'leg' },
      { id: 'j2', type: 'dado', part: 'apron', end: 'endA', host: 'leg2' },
    ]);
    expect(r.issues).toContainEqual(expect.objectContaining({ level: 'error', joint: 'j2' }));
    expect(r.cut.apron!.length).toBe(21); // first joint still counts
  });

  it('reports missing parts and self-joins', () => {
    const r = run([leg], [
      { id: 'j1', type: 'butt', part: 'nope', end: 'endA', host: 'leg' },
      { id: 'j2', type: 'butt', part: 'leg', end: 'endA', host: 'leg' },
    ]);
    expect(r.issues.map((i) => i.message)).toEqual([
      'Butt joint "j1" refers to missing part "nope"',
      'Butt joint "j2" joins part "leg" to itself',
    ]);
  });

  it('reports unknown stock and sheet parts without a width', () => {
    const r = run([{ id: 'a', stock: 'unobtainium', length: 5 }, { id: 'b', stock: 'sheet-ply-3-4', length: 5 }], []);
    expect(r.issues.map((i) => i.message)).toEqual(['a: unknown stock "unobtainium"', 'b: sheet-goods parts need a width']);
  });

  it('warns when a part is longer than any board sold', () => {
    const r = run([{ id: 'long', stock: 's4s-1x3', length: '9\'' }], []);
    expect(r.issues[0]!.message).toMatch(/longer than the longest 1x3 sold \(8'\)/);
  });
});
