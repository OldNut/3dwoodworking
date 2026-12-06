import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { parseProject, solve, type Project } from '../src/core/index.js';
import { loadManifold, shapeMesh, type ManifoldModule } from '../src/geometry/solids.js';

let m: ManifoldModule;
beforeAll(async () => {
  m = await loadManifold();
});

const load = (name: string) => parseProject(readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8'));
const volume = (project: Project, id: string) => shapeMesh(m, solve(project).shapes.get(id)!).volume;

describe('part shapes', () => {
  it('aprons are cut length with tenons; legs lose two mortises', () => {
    const p = load('side-table.json');
    // Apron body 3/4 × 2-1/2 × 13, plus two tenons 1/4 × 2 × 3/4.
    expect(volume(p, 'apron-f')).toBeCloseTo(0.75 * 2.5 * 13 + 2 * (0.25 * 2 * 0.75), 4);
    // Leg 1-1/2 × 1-1/2 × 23-1/4, minus two mortises 1/4 × 2 × 13/16 that meet at a corner of the leg.
    const leg = 1.5 * 1.5 * 23.25;
    const mortise = 0.25 * 2 * (13 / 16);
    const overlap = 0.0625 * 0.0625 * 2; // the 1/16" mortise clearances cross inside the leg
    expect(volume(p, 'leg-fl')).toBeCloseTo(leg - 2 * mortise + overlap, 4);
  });

  it('bookcase sides lose their dados, rabbet and groove', () => {
    const p = load('bookcase.json');
    const t = 23 / 32;
    const side = t * 10 * 36;
    const dado = t * 0.25 * 9.5; // as wide as the shelf, 1/4" deep, 9-1/2" long
    const rabbet = t * 0.375 * 10; // 23/32" wide × 3/8" deep across the 10" width
    const groove = 0.25 * 0.25 * 35; // 1/4" × 1/4" along the 35" back
    expect(volume(p, 'side-l')).toBeCloseTo(side - 3 * dado - rabbet - groove, 3);
    // Shelves are their cut size: 23-1/16" long.
    expect(volume(p, 'shelf-1')).toBeCloseTo(t * 9.5 * 23.0625, 4);
  });

  it('a mitered corner splits the corner square between the two parts', () => {
    const frame: Project = {
      format: 'woodcad-project',
      version: 1,
      name: 'frame',
      settings: {},
      stock: [],
      parts: [
        { id: 'a', name: 'Rail', stock: 's4s-1x3', length: 20, position: [0, 0, 0] },
        { id: 'b', name: 'Stile', stock: 's4s-1x3', length: 20, position: [0, 0, 0], rotation: [0, 3, 0] },
      ],
      joints: [{ id: 'm', type: 'miter', a: { part: 'a', end: 'endA' }, b: { part: 'b', end: 'endA' } }],
    };
    const half = (0.75 * 2.5 * 2.5) / 2;
    expect(volume(frame, 'a')).toBeCloseTo(0.75 * 2.5 * 20 - half, 4);
    expect(volume(frame, 'b')).toBeCloseTo(0.75 * 2.5 * 20 - half, 4);
  });

  it('a corner half-lap takes half the thickness from each part', () => {
    const frame: Project = {
      format: 'woodcad-project',
      version: 1,
      name: 'frame',
      settings: {},
      stock: [],
      parts: [
        { id: 'a', name: 'Rail', stock: 's4s-1x3', length: 20, position: [0, 0, 0] },
        { id: 'b', name: 'Stile', stock: 's4s-1x3', length: 20, position: [0, 0, 0], rotation: [0, 3, 0] },
      ],
      joints: [{ id: 'l', type: 'half-lap-corner', a: { part: 'a', end: 'endA' }, b: { part: 'b', end: 'endA' } }],
    };
    const lap = 0.375 * 2.5 * 2.5;
    expect(volume(frame, 'a')).toBeCloseTo(0.75 * 2.5 * 20 - lap, 4);
    expect(volume(frame, 'b')).toBeCloseTo(0.75 * 2.5 * 20 - lap, 4);
  });
});
