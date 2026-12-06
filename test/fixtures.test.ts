import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildCutList, formatCutListText, formatInches, loadProject, ProjectLoadError, solve } from '../src/core/index.js';

function load(name: string) {
  const project = loadProject(JSON.parse(readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8')));
  const solved = solve(project);
  return { solved, cutList: buildCutList(solved) };
}

/** Rows as plain text for readable assertions: "qty | names | T × W × L | notes". */
function rows(cutList: ReturnType<typeof buildCutList>) {
  return cutList.sections.map((s) => ({
    stock: `${s.stock.name}${s.species ? ` ${s.species}` : ''}`,
    rows: s.rows.map(
      (r) =>
        `${r.qty} | ${r.names.join(', ')} | ${formatInches(r.thickness)} × ${formatInches(r.width)} × ${formatInches(r.length)} | ${r.notes.join('; ')}`,
    ),
  }));
}

describe('side table fixture', () => {
  const { solved, cutList } = load('side-table.json');

  it('has no problems', () => {
    expect(solved.issues).toEqual([]);
  });

  it('produces the expected cut list', () => {
    expect(rows(cutList)).toEqual([
      { stock: '2x2 Pine', rows: ['4 | Leg | 1-1/2" × 1-1/2" × 23-1/4" | 2× mortise 1/4" × 2" × 13/16" deep at 20-3/4" from end A'] },
      {
        stock: '1x3 Poplar',
        rows: [
          '2 | Front apron, Back apron | 3/4" × 2-1/2" × 14-1/2" | tenon 1/4" × 2" × 3/4" long, both ends',
          '2 | Side apron | 3/4" × 2-1/2" × 12-1/2" | tenon 1/4" × 2" × 3/4" long, both ends',
        ],
      },
      { stock: '1x10 Poplar', rows: ['2 | Top board | 3/4" × 8" × 18" | '] },
    ]);
    expect(cutList.sections[1]!.totalLength).toBe(54);
  });

  it('warns when default 1" tenons would run into each other inside the legs', () => {
    const project = loadProject(JSON.parse(readFileSync(new URL('../fixtures/side-table.json', import.meta.url), 'utf8')));
    for (const j of project.joints) if (j.type === 'mortise-tenon') delete j.tenonLength;
    const messages = solve(project).issues.map((i) => i.message);
    expect(messages).toHaveLength(4);
    expect(messages[0]).toBe('Tenons on Front apron and Side apron run into each other inside Leg. Shorten them or miter their ends.');
  });

  it('warns when joined parts are moved apart', () => {
    const project = loadProject(JSON.parse(readFileSync(new URL('../fixtures/side-table.json', import.meta.url), 'utf8')));
    project.parts.find((p) => p.id === 'leg-fr')!.position![0] += 3;
    expect(solve(project).issues.map((i) => i.message)).toContain('Front apron and Leg no longer meet, but are still joined ("mt-f-r")');
  });

  it('changing the table size updates cut lengths, keeping the tenons', () => {
    const project = loadProject(JSON.parse(readFileSync(new URL('../fixtures/side-table.json', import.meta.url), 'utf8')));
    for (const p of project.parts) if (p.name === 'Front apron' || p.name === 'Back apron') p.length += 2;
    const apron = solve(project).parts.find((p) => p.part.id === 'apron-f')!;
    expect(apron.cutLength).toBe(16.5);
  });
});

describe('bookcase fixture', () => {
  const { solved, cutList } = load('bookcase.json');

  it('has no problems', () => {
    expect(solved.issues).toEqual([]);
  });

  it('produces the expected cut list', () => {
    expect(rows(cutList)).toEqual([
      {
        stock: '3/4 plywood Birch',
        rows: [
          '2 | Side | 23/32" × 10" × 36" | rabbet 23/32" wide × 3/8" deep, one end; ' +
            'dado 23/32" wide × 1/4" deep at 3" from end A; ' +
            'dado 23/32" wide × 1/4" deep at 13-1/2" from end A; ' +
            'dado 23/32" wide × 1/4" deep at 24" from end A; ' +
            'groove 1/4" wide × 1/4" deep, 1/4" from edge',
          '1 | Top | 23/32" × 10" × 23-5/16" | ',
          '3 | Bottom, Shelf | 23/32" × 9-1/2" × 23-1/16" | ',
        ],
      },
      { stock: '1/4 plywood Birch', rows: ['1 | Back | 7/32" × 22-15/16" × 35" | '] },
    ]);
  });

  it('prints as text', () => {
    const text = formatCutListText(cutList, solved.issues);
    expect(text).toContain('3/4 plywood · Birch (sheet goods)');
    expect(text).toContain('≈ 0.35 of a 4×8 sheet');
  });
});

describe('loadProject', () => {
  it('lists every problem at once', () => {
    try {
      loadProject({
        format: 'something-else',
        version: 1,
        name: 'x',
        parts: [
          { id: 'a', stock: 's4s-1x3', length: 'twelve' },
          { id: 'b', stock: 's4s-1x3', length: 12 },
          { id: 'b', stock: 's4s-1x3', length: 12 },
        ],
        joints: [{ id: 'j', type: 'dovetail' }],
      });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(ProjectLoadError);
      const problems = (e as ProjectLoadError).problems;
      expect(problems).toHaveLength(4);
      expect(problems[0]).toMatch(/^format:/);
      expect(problems[1]).toMatch(/^parts\[0\]\.length: Can't read "twelve"/);
      expect(problems[2]).toMatch(/^joints\[0\]\.type: must be one of/);
      expect(problems[3]).toMatch(/id "b" is used more than once/);
    }
  });

  it('round-trips through JSON (lengths saved as numbers)', () => {
    const original = load('bookcase.json').solved.project;
    expect(loadProject(JSON.parse(JSON.stringify(original)))).toEqual(original);
  });
});
