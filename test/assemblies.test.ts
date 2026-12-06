import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { expandItems, itemsBox, loadProject, ProjectLoadError, solve, tableBase, TABLE_BASE_DEFAULTS } from '../src/core/index.js';
import { useStore } from '../src/ui/store.js';

const s = () => useStore.getState();
const part = (id: string) => s().project.parts.find((p) => p.id === id)!;

describe('assemblies in the editor', () => {
  beforeEach(() => s().replaceProject(tableBase(TABLE_BASE_DEFAULTS), null));

  it('the table template makes a Base and a Top, fastened together', () => {
    const { project } = s();
    expect(project.assemblies!.map((a) => a.name)).toEqual(['Base', 'Top']);
    expect(project.joints.filter((j) => j.type === 'other').length).toBeGreaterThan(0);
    expect(solve(project).issues).toEqual([]);
  });

  it('clicking a board picks its assembly; double-click goes inside; Esc comes back out', () => {
    s().clickPart('top-1', false);
    expect(s().selection).toEqual(['top-asm']);
    s().enterAt('top-1');
    expect(s().focus).toBe('top-asm');
    expect(s().selection).toEqual(['top-1']);
    s().clickPart('top-2', false); // still inside
    expect(s().selection).toEqual(['top-2']);
    s().exitFocus();
    expect(s().focus).toBeNull();
    expect(s().selection).toEqual(['top-asm']);
    s().clickPart('leg-fl', false); // somewhere else entirely
    expect(s().selection).toEqual(['base']);
  });

  it('moves an assembly as one, and nothing else', () => {
    const y1 = part('top-1').position![1];
    const y2 = part('top-2').position![1];
    const apron = part('apron-f').length;
    s().select(['top-asm']);
    s().moveSelection([0, 2, 0]);
    expect(part('top-1').position![1]).toBe(y1 + 2);
    expect(part('top-2').position![1]).toBe(y2 + 2);
    expect(part('apron-f').length).toBe(apron);
  });

  it('turns an assembly rigidly: the boards stay side by side', () => {
    s().select(['top-asm']);
    const box = itemsBox(s().project, ['top-asm'])!;
    s().rotateSelection(1);
    const after = itemsBox(s().project, ['top-asm'])!;
    // 18 × 16 becomes 16 × 18, around the same middle.
    expect(after.max[0] - after.min[0]).toBeCloseTo(box.max[2] - box.min[2], 6);
    expect(after.max[2] - after.min[2]).toBeCloseTo(box.max[0] - box.min[0], 6);
    const b1 = part('top-1');
    const b2 = part('top-2');
    expect(b1.rotation).toEqual([0, 1, 0]);
    expect(b2.rotation).toEqual([0, 1, 0]);
    // They still meet edge to edge (one 8" board apart along X now).
    expect(Math.abs(b1.position![0] - b2.position![0])).toBeCloseTo(8, 6);
  });

  it('copies and pastes an assembly with its own joints, but not joints to outside parts', () => {
    s().select(['base']);
    s().copySelection();
    s().paste();
    const { project, selection } = s();
    expect(selection).toHaveLength(1);
    const copy = project.assemblies!.find((a) => a.id === selection[0])!;
    expect(copy.name).toBe('Base');
    const parts = expandItems(project, [copy.id]);
    expect(parts).toHaveLength(8);
    const inCopy = project.joints.filter((j) => 'part' in j && parts.includes(j.part));
    expect(inCopy).toHaveLength(8); // the mortise and tenons
    expect(project.joints.filter((j) => j.type === 'other' && parts.includes(j.a.part))).toHaveLength(0);
    expect(solve(project).issues.filter((i) => i.level === 'error')).toEqual([]);
  });

  it('a leg moved inside the base still stretches its aprons', () => {
    s().clickPart('leg-fr', false);
    s().enterAt('leg-fr');
    expect(s().selection).toEqual(['leg-fr']);
    const len = part('apron-f').length;
    s().moveSelection([2, 0, 0]);
    expect(part('apron-f').length).toBe(len + 2);
  });

  it('groups, ungroups and deletes', () => {
    s().select(['top-asm', 'base']);
    s().groupSelection('Table');
    const id = s().selection[0]!;
    expect(s().project.assemblies!.find((a) => a.id === id)!.members).toEqual(['top-asm', 'base']);
    s().ungroupSelection();
    expect(s().selection.sort()).toEqual(['base', 'top-asm']);
    s().select(['top-asm']);
    s().deleteSelection();
    expect(s().project.parts.some((p) => p.id.startsWith('top'))).toBe(false);
    expect(s().project.joints.some((j) => j.type === 'other')).toBe(false);
    expect(s().project.assemblies!.map((a) => a.name)).toEqual(['Base']);
  });
});

describe('loading assemblies', () => {
  const base = {
    format: 'woodcad-project',
    version: 1,
    name: 't',
    parts: [
      { id: 'p1', name: 'A', stock: 's4s-1x3', length: 10 },
      { id: 'p2', name: 'B', stock: 's4s-1x3', length: 10 },
    ],
    joints: [],
  };
  it('reads them', () => {
    const p = loadProject({ ...base, assemblies: [{ id: 'a1', name: 'Pair', members: ['p1', 'p2'] }] });
    expect(p.assemblies).toEqual([{ id: 'a1', name: 'Pair', members: ['p1', 'p2'] }]);
    expect(loadProject(base).assemblies).toBeUndefined();
  });
  it('refuses unknown members, a part in two assemblies, and loops', () => {
    const bad = (assemblies: unknown) => {
      try {
        loadProject({ ...base, assemblies });
        return [];
      } catch (e) {
        return (e as ProjectLoadError).problems;
      }
    };
    expect(bad([{ id: 'a1', name: 'X', members: ['nope'] }])[0]).toMatch(/not a part or assembly/);
    expect(bad([{ id: 'a1', name: 'X', members: ['p1'] }, { id: 'a2', name: 'Y', members: ['p1'] }])[0]).toMatch(/already in/);
    expect(bad([{ id: 'a1', name: 'X', members: ['a2'] }, { id: 'a2', name: 'Y', members: ['a1'] }]).some((m) => /inside itself/.test(m))).toBe(
      true,
    );
  });
});

describe('nested assemblies and hinged doors', () => {
  const cabinet = () =>
    loadProject(JSON.parse(readFileSync(new URL('../fixtures/cabinet.json', import.meta.url), 'utf8')));
  let outer = '';
  beforeEach(() => {
    s().replaceProject(cabinet(), null);
    s().select(['case', 'door']);
    s().groupSelection();
    outer = s().selection[0]!;
  });

  it('starts as the case and a loose door', () => {
    s().replaceProject(cabinet(), null);
    s().clickPart('side-l', false);
    expect(s().selection).toEqual(['case']);
    s().clickPart('door', false);
    expect(s().selection).toEqual(['door']);
  });

  it('clicks go one level in at a time', () => {
    s().clickPart('side-l', false);
    expect(s().selection).toEqual([outer]);
    s().enterAt('side-l');
    expect(s().selection).toEqual(['case']);
    s().enterAt('side-l');
    expect(s().selection).toEqual(['side-l']);
    expect(s().focus).toBe('case');
  });

  it('a door hinged to the case goes along when the case moves', () => {
    s().clickPart('side-l', false);
    s().enterAt('side-l'); // the case, not the door
    const z = part('door').position![2];
    s().moveSelection([0, 0, 3]);
    expect(part('door').position![2]).toBe(z + 3);
    expect(solve(s().project).issues).toEqual([]);
  });
});

describe('turning a hinged cabinet', () => {
  beforeEach(() => s().replaceProject(loadProject(JSON.parse(readFileSync(new URL('../fixtures/cabinet.json', import.meta.url), 'utf8'))), null));

  const hingeSide = () => {
    const h = s().project.joints.find((j) => j.type === 'hinge')!;
    return h.type === 'hinge' ? h.side : undefined;
  };

  it('turning the whole cabinet keeps the hinges where they were', () => {
    s().select(['case', 'door']);
    s().rotateSelection(1);
    s().rotateSelection(1);
    expect(hingeSide()).toBe('endA');
    expect(solve(s().project).issues).toEqual([]);
  });

  it('flipping just the door moves the hinges to the end now next to the case side', () => {
    s().select(['door']);
    s().rotateSelection(1);
    s().rotateSelection(1);
    expect(hingeSide()).toBe('endB');
  });
});
