import { beforeAll, describe, expect, it } from 'vitest';
import {
  box,
  BOX_DEFAULTS,
  buildCutList,
  fitDoor,
  hingeDraft,
  hingedEdgeLength,
  hingeParams,
  loadProject,
  partGeometry,
  serializeProject,
  solve,
  StockLibrary,
  visiblePlacements,
  type HingeJoint,
  type Part,
  type Project,
} from '../src/core/index.js';
import { loadManifold, shapeMesh, type ManifoldModule } from '../src/geometry/solids.js';

let m: ManifoldModule;
beforeAll(async () => {
  m = await loadManifold();
});

const lib = new StockLibrary([]);
const geo = (p: Part) => partGeometry(p, lib.get(p.stock)!)!;
const T = 23 / 32;

/** A 21-1/2" wide, 30" tall case of 1x12s, open at the front (z = 11-1/4). */
function cabinet(door: Part): Project {
  return {
    format: 'woodcad-project',
    version: 1,
    name: 'cabinet',
    settings: {},
    stock: [],
    parts: [
      { id: 'side-l', name: 'Side', stock: 's4s-1x12', length: 30, position: [0, 0, 0], rotation: [0, 0, 1] },
      { id: 'side-r', name: 'Side', stock: 's4s-1x12', length: 30, position: [20.75, 0, 0], rotation: [0, 0, 1] },
      { id: 'top', name: 'Top', stock: 's4s-1x12', length: 20, position: [0.75, 29.25, 0] },
      { id: 'bottom', name: 'Bottom', stock: 's4s-1x12', length: 20, position: [0.75, 0, 0] },
      door,
    ],
    joints: [],
  };
}

const insetDoor: Part = { id: 'door', name: 'Door', stock: 'sheet-ply-3-4', length: 19, width: 27, position: [1, 1, 10.5], rotation: [1, 0, 0] };

function withHinge(p: Project, draft: Omit<HingeJoint, 'id'>): Project {
  return { ...p, joints: [...p.joints, { ...draft, id: 'h' } as HingeJoint] };
}

function fitted(p: Project): Project {
  const j = p.joints.find((x) => x.type === 'hinge') as HingeJoint;
  const visible = visiblePlacements(p, lib);
  const door = visible.get(j.door)!;
  const params = hingeParams(j, hingedEdgeLength(j.side, door.dims));
  const others = [...visible].filter(([id]) => id !== j.door).map(([id, pl]) => ({ id, box: pl.box }));
  const fit = fitDoor(j, params, door, others, visible.get(j.case)!)!;
  return { ...p, parts: p.parts.map((x) => (x.id === j.door ? { ...x, ...fit } : x)) };
}

describe('inset door', () => {
  const draft = hingeDraft({ id: 'door', placement: geo(insetDoor).placement }, { id: 'side-l', placement: geo(cabinet(insetDoor).parts[0]!).placement });

  it('is hinged on the side next to the case side, inset', () => {
    expect(draft).toEqual({ type: 'hinge', door: 'door', side: 'endA', case: 'side-l', mounting: 'inset' });
  });

  it('fits the opening less a 1/16" gap all round', () => {
    const p = fitted(withHinge(cabinet(insetDoor), draft));
    const door = p.parts.find((x) => x.id === 'door')!;
    expect(door.length).toBe(20 - 1 / 8);
    expect(door.width).toBe(28.5 - 1 / 8);
    expect(door.position).toEqual([0.8125, 0.8125, 10.5]);
  });

  it('gets two butt hinge mortises, and the case side gets two too', () => {
    const p = fitted(withHinge(cabinet(insetDoor), draft));
    const solved = solve(p);
    expect(solved.issues).toEqual([]);
    const mortise = 2.5 * (1 / 16) * (T - 1 / 8);
    const door = solved.parts.find((x) => x.part.id === 'door')!;
    expect(shapeMesh(m, solved.shapes.get('door')!).volume).toBeCloseTo(T * door.width * door.length - 2 * mortise, 4);
    expect(shapeMesh(m, solved.shapes.get('side-l')!).volume).toBeCloseTo(0.75 * 11.25 * 30 - 2 * 2.5 * (1 / 16) * (T - 1 / 8), 4);
    const list = buildCutList(solved);
    expect(list.hardware).toEqual([{ qty: 2, item: 'butt hinge 2-1/2"' }]);
    expect(list.sections.flatMap((s) => s.rows.flatMap((r) => r.notes))).toContain('2 hinge mortises 2-1/2" long × 1/16" deep, 3" from the ends');
  });

  it('warns when the door would hit something as it opens', () => {
    const p = fitted(withHinge(cabinet(insetDoor), draft));
    // A board sticking out in front of the cabinet, in the door's path.
    p.parts.push({ id: 'shelf', name: 'Shelf', stock: 's4s-1x6', length: 10, position: [5, 10, 12] });
    const issues = solve(p).issues;
    expect(issues).toHaveLength(1);
    expect(issues[0]!.message).toMatch(/^Door hits Shelf when opened to \d+°/);
  });

  it('saves and loads', () => {
    const p = withHinge(cabinet(insetDoor), { ...draft, kind: 'butt', count: 3, maxAngle: 90 });
    expect(loadProject(JSON.parse(serializeProject(p)))).toEqual(p);
  });
});

describe('overlay door with European hinges', () => {
  const door: Part = { id: 'door', name: 'Door', stock: 'sheet-ply-3-4', length: 20.5, width: 28, position: [0.5, 1, 11.25], rotation: [1, 0, 0] };
  const draft = hingeDraft({ id: 'door', placement: geo(door).placement }, { id: 'side-l', placement: geo(cabinet(door).parts[0]!).placement });

  it('is an overlay door', () => expect(draft.mounting).toBe('overlay'));

  it('fits the opening plus 1/2" all round, and gets cup bores', () => {
    const p = fitted(withHinge(cabinet(door), draft));
    const d = p.parts.find((x) => x.id === 'door')!;
    expect([d.length, d.width]).toEqual([21, 29.5]);
    expect(d.position).toEqual([0.25, 0.25, 11.25]);
    const solved = solve(p);
    expect(solved.issues).toEqual([]);
    const cup = Math.PI * (35 / 25.4 / 2) ** 2 * 0.5;
    // The 48-sided bore is a touch smaller than a true circle.
    expect(shapeMesh(m, solved.shapes.get('door')!).volume).toBeCloseTo(T * 21 * 29.5 - 2 * cup, 1);
    expect(buildCutList(solved).hardware).toEqual([{ qty: 2, item: 'European cup hinge 35 mm, full overlay' }]);
  });
});

describe('box lid', () => {
  const project = box({ ...BOX_DEFAULTS, bottom: undefined });
  const lid: Part = { id: 'lid', name: 'Lid', stock: 's4s-1x10', length: 11, width: 7, position: [0.5, 3.5, 0.5] };
  project.parts.push(lid);
  const back = project.parts.find((x) => x.id === 'back')!;
  const draft = hingeDraft({ id: 'lid', placement: geo(lid).placement }, { id: 'back', placement: geo(back).placement });

  it('is a lid hinged at the back', () => {
    expect(draft.mounting).toBe('lid');
    expect(draft.side).toBe('edgeA');
  });

  it('fits the outside of the box and opens without hitting it', () => {
    const p = fitted(withHinge(project, draft));
    const l = p.parts.find((x) => x.id === 'lid')!;
    expect([l.length, l.width, l.position]).toEqual([12, 8, [0, 3.5, 0]]);
    expect(solve(p).issues).toEqual([]);
  });
});
