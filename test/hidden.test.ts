import { describe, expect, it } from 'vitest';
import { hiddenBy, hiddenParts } from '../src/core/assemblies.js';
import { buildCutList } from '../src/core/cutlist.js';
import { ProjectEditor } from '../src/core/edits.js';
import { PROJECT_FORMAT, PROJECT_VERSION, type Project } from '../src/core/model.js';
import { loadProject, serializeProject } from '../src/core/project.js';
import { solve } from '../src/core/solve.js';

function project(): Project {
  const e = new ProjectEditor({ format: PROJECT_FORMAT, version: PROJECT_VERSION, name: 'Test', settings: {}, stock: [], parts: [], joints: [] });
  for (const [id, x] of [['a', 0], ['b', 10], ['c', 20]] as const)
    e.apply('add_part', { id, name: `Board ${id}`, stock: 's4s-1x4', length: 10, at: [x, 0, 0], length_along: 'x', thickness_along: 'y' });
  e.apply('group_items', { items: ['b', 'c'], name: 'Pair' });
  return e.project;
}

describe('hidden parts and assemblies', () => {
  it('hides a part, or everything in a hidden assembly', () => {
    const p = project();
    expect([...hiddenParts(p)]).toEqual([]);
    p.parts.find((x) => x.id === 'a')!.hidden = true;
    p.assemblies![0]!.hidden = true;
    expect([...hiddenParts(p)].sort()).toEqual(['a', 'b', 'c']);
    expect(hiddenBy(p, 'b')?.name).toBe('Pair');
    expect(hiddenBy(p, 'a')).toBeUndefined();
  });

  it('is saved and loaded', () => {
    const p = project();
    p.parts[0]!.hidden = true;
    p.assemblies![0]!.hidden = true;
    const back = loadProject(JSON.parse(serializeProject(p)));
    expect(back.parts[0]!.hidden).toBe(true);
    expect(back.parts[1]!.hidden).toBeUndefined();
    expect(back.assemblies![0]!.hidden).toBe(true);
  });

  it('stays in the cut list', () => {
    const p = project();
    for (const part of p.parts) part.hidden = true;
    const rows = buildCutList(solve(p)).sections.flatMap((s) => s.rows);
    expect(rows.reduce((n, r) => n + r.qty, 0)).toBe(3);
  });
});
