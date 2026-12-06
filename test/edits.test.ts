import { describe, expect, it } from 'vitest';
import { describeProject, EditError, orientation, ProjectEditor } from '../src/core/edits.js';
import { PROJECT_FORMAT, PROJECT_VERSION, type Project } from '../src/core/model.js';
import { placePart } from '../src/core/placement.js';
import { solve } from '../src/core/solve.js';

const empty = (): Project => ({ format: PROJECT_FORMAT, version: PROJECT_VERSION, name: 'Test', settings: {}, stock: [], parts: [], joints: [] });

/** Two legs and a front apron between them, set back 1/4" from the front faces. */
function frame() {
  const e = new ProjectEditor(empty());
  const leg = { stock: 'construction-2x2', length: 24, length_along: 'y', thickness_along: 'x' };
  e.apply('add_part', { id: 'leg-l', name: 'Leg', at: [0, 0, 14.5], ...leg });
  e.apply('add_part', { id: 'leg-r', name: 'Leg', at: [16.5, 0, 14.5], ...leg });
  e.apply('add_part', {
    id: 'apron',
    name: 'Front apron',
    stock: 's4s-1x3',
    length: 15,
    at: [1.5, 21.5, 15],
    length_along: 'x',
    thickness_along: 'z',
  });
  return e;
}

describe('orientation', () => {
  it('lays length and thickness along the named axes', () => {
    const p = placePart({ length: 24, thickness: 1.5, width: 3.5 }, [0, 0, 0], orientation('y', 'x'));
    expect(p.lengthDir.axis).toBe(1);
    expect(p.thicknessDir.axis).toBe(0);
    expect(p.widthDir.axis).toBe(2);
    expect(p.box.max).toEqual([1.5, 24, 3.5]);
  });

  it('refuses the same axis twice', () => {
    expect(() => orientation('x', 'x')).toThrow(EditError);
  });
});

describe('ProjectEditor', () => {
  it('builds parts where it is told and joins them', () => {
    const e = frame();
    expect(e.apply('join_parts', { a: 'apron', b: 'leg-l', type: 'mortise-tenon' })).toMatch(/Added j1: Mortise/);
    e.apply('join_parts', { a: 'apron', b: 'leg-r', type: 'mortise-tenon', options: { tenonLength: 1 } });
    const s = e.solved();
    expect(s.issues).toEqual([]);
    const apron = s.parts.find((p) => p.part.id === 'apron')!;
    expect(apron.length).toBe(15);
    expect(apron.cutLength).toBeGreaterThan(15); // tenons on both ends
    expect(e.project.joints.find((j) => j.id === 'j2')).toMatchObject({ type: 'mortise-tenon', tenonLength: 1 });
  });

  it('explains why parts that do not touch cannot be joined', () => {
    const e = frame();
    e.apply('move_items', { items: ['apron'], by: [0, 0, 3] });
    expect(() => e.apply('join_parts', { a: 'apron', b: 'leg-l', type: 'dado' })).toThrow(/don't touch/);
  });

  it('says which joints fit when the asked-for one does not', () => {
    const e = frame();
    expect(() => e.apply('join_parts', { a: 'apron', b: 'leg-l', type: 'miter' })).toThrow(/Joints that fit here: butt, mortise-tenon/);
  });

  it('a failed edit changes nothing', () => {
    const e = frame();
    const before = structuredClone(e.project);
    expect(() => e.apply('add_part', { name: 'X', stock: 'nope', length: 3, at: [0, 0, 0], length_along: 'x', thickness_along: 'y' })).toThrow(
      /Unknown stock/,
    );
    expect(() => e.apply('update_part', { id: 'apron', length: -2 })).toThrow(EditError);
    expect(e.project).toEqual(before);
    expect(e.changes).toBe(3);
  });

  it('joined ends follow when a leg moves', () => {
    const e = frame();
    e.apply('join_parts', { a: 'apron', b: 'leg-l', type: 'mortise-tenon' });
    e.apply('join_parts', { a: 'apron', b: 'leg-r', type: 'mortise-tenon' });
    const msg = e.apply('move_items', { items: ['leg-r'], by: [2, 0, 0] });
    expect(msg).toMatch(/followed: apron/);
    expect(e.project.parts.find((p) => p.id === 'apron')!.length).toBe(17);
    expect(e.solved().issues).toEqual([]);
  });

  it('turns parts and groups them', () => {
    const e = frame();
    expect(e.apply('group_items', { items: ['leg-l', 'leg-r', 'apron'], name: 'Front' })).toMatch(/assembly a1/);
    e.apply('turn_items', { items: ['a1'], axis: 'y', quarter_turns: 2 });
    e.apply('rename_assembly', { id: 'a1', name: 'Back' });
    expect(e.project.assemblies).toEqual([{ id: 'a1', name: 'Back', members: ['leg-l', 'leg-r', 'apron'] }]);
    e.apply('ungroup', { id: 'a1' });
    expect(e.project.assemblies).toBeUndefined();
  });

  it('a new joint on the same end replaces the old one', () => {
    const e = frame();
    e.apply('join_parts', { a: 'apron', b: 'leg-l', type: 'mortise-tenon' });
    expect(e.apply('join_parts', { a: 'leg-l', b: 'apron', type: 'butt', options: { fastener: 'pocket screws' } })).toMatch(/replaced j1/);
    expect(e.project.joints).toHaveLength(1);
    expect(e.project.joints[0]).toMatchObject({ type: 'butt', fastener: 'pocket screws' });
  });

  it('will not let options rewire a joint', () => {
    const e = frame();
    expect(() => e.apply('join_parts', { a: 'apron', b: 'leg-l', type: 'butt', options: { host: 'leg-r' } })).toThrow(/can't be set/);
  });

  it('starts from a template with defaults filled in', () => {
    const e = new ProjectEditor(empty());
    e.apply('start_from_template', { template: 'table', params: { width: 30, height: 29 } });
    expect(e.project.parts.length).toBeGreaterThan(8);
    expect(solve(e.project).issues).toEqual([]);
    expect(() => e.apply('start_from_template', { template: 'chair' })).toThrow(/Templates/);
  });

  it('removes items with their joints and sets species', () => {
    const e = frame();
    e.apply('join_parts', { a: 'apron', b: 'leg-l', type: 'butt' });
    e.apply('remove_items', { items: ['leg-l'] });
    expect(e.project.joints).toEqual([]);
    e.apply('set_project', { name: 'Bench', species: { s4s: 'Oak' } });
    expect(e.project.settings.defaultSpecies).toEqual({ s4s: 'Oak' });
    expect(e.project.name).toBe('Bench');
  });

  it('describes the project with ids, sizes and where parts sit', () => {
    const e = frame();
    e.apply('join_parts', { a: 'apron', b: 'leg-l', type: 'mortise-tenon' });
    const text = describeProject(e.project);
    expect(text).toContain('- apron: "Front apron", 1x3 (s4s-1x3), 15 × 2.5 × 0.75');
    expect(text).toContain('length along x, thickness along z, box [1.5, 21.5, 15] → [16.5, 24, 15.75]');
    expect(text).toMatch(/- j1: Mortise & tenon between apron "Front apron" and leg-l "Leg"/);
    expect(text).toContain('Problems: none.');
  });

  it('unknown edits are refused', () => {
    expect(() => new ProjectEditor(empty()).apply('explode', {})).toThrow(/no edit called/);
  });
});

describe('summarizeChanges', () => {
  it('lists parts and joints added, resized and moved', async () => {
    const { summarizeChanges } = await import('../src/core/edits.js');
    const e = frame();
    const before = structuredClone(e.project);
    e.apply('join_parts', { a: 'apron', b: 'leg-l', type: 'mortise-tenon' });
    e.apply('join_parts', { a: 'apron', b: 'leg-r', type: 'mortise-tenon' });
    e.apply('move_items', { items: ['leg-r'], by: [2, 0, 0] });
    e.apply('add_part', { name: 'Leg', stock: 'construction-2x2', length: 24, at: [0, 0, 0], length_along: 'y', thickness_along: 'x' });
    expect(summarizeChanges(before, e.project)).toEqual([
      'Added 1 part: Leg',
      'Resized Front apron',
      'Moved Leg',
      'Added 2 joints (mortise & tenon)',
    ]);
  });
});
