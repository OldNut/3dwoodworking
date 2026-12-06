import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { followAnchors, parseProject, repairJointEnds, rotateAboutCenter, solve, type Project } from '../src/core/index.js';

const load = (name: string) => parseProject(readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8'));
const part = (p: Project, id: string) => p.parts.find((x) => x.id === id)!;

describe('followAnchors', () => {
  it('moving a leg outward stretches the aprons joined to it', () => {
    const before = load('side-table.json');
    const after = structuredClone(before);
    part(after, 'leg-fr').position![0] += 2; // move the front right leg 2" to the right
    const adjusted = followAnchors(before, after, ['leg-fr']);
    expect(adjusted).toEqual(['apron-f']);
    expect(part(after, 'apron-f').length).toBe(15);
    expect(part(after, 'apron-f').position).toEqual([1.5, 20.75, 13]);
    // The side apron runs front-to-back, so moving the leg sideways doesn't change it.
    expect(part(after, 'apron-r').length).toBe(11);
  });

  it('moving a leg that an end-A joint sits against moves that end', () => {
    const before = load('side-table.json');
    const after = structuredClone(before);
    part(after, 'leg-bl').position![2] -= 3; // back left leg 3" further back
    followAnchors(before, after, ['leg-bl']);
    expect(part(after, 'apron-l').length).toBe(14);
    expect(part(after, 'apron-l').position![2]).toBe(-1.5);
  });

  it('corner joints follow the outside face, and carry on to the next part', () => {
    const before = load('bookcase.json');
    const after = structuredClone(before);
    part(after, 'side-r').position![0] += 6; // widen the bookcase by 6"
    const adjusted = followAnchors(before, after, ['side-r']);
    expect(adjusted.sort()).toEqual(['back', 'bottom', 'shelf-1', 'shelf-2', 'top']);
    expect(part(after, 'top').length).toBe(30); // outside dimension (rabbet corner)
    expect(part(after, 'shelf-1').length).toBe(28.5625); // between the sides
    expect(part(after, 'back').width).toBe(28.5625);
    const cut = solve(after).parts.find((p) => p.part.id === 'shelf-1')!;
    expect(cut.cutLength).toBe(29.0625);
  });

  it('parts that were not touching do not follow', () => {
    const before = load('side-table.json');
    part(before, 'apron-f').length = 12; // now there's a gap at the right leg
    const after = structuredClone(before);
    part(after, 'leg-fr').position![0] += 2;
    expect(followAnchors(before, after, ['leg-fr'])).toEqual([]);
  });
});

describe('repairJointEnds', () => {
  it('a 180° turn swaps which end the joints are on', () => {
    const p = load('side-table.json');
    const apron = part(p, 'apron-f');
    let next = { rotation: apron.rotation!, position: apron.position! };
    for (let i = 0; i < 2; i++) next = rotateAboutCenter({ length: 13, thickness: 0.75, width: 2.5 }, next.position, next.rotation, 1);
    apron.rotation = next.rotation;
    apron.position = next.position;
    repairJointEnds(p, ['apron-f']);
    const ends = Object.fromEntries(
      p.joints.filter((j) => j.type === 'mortise-tenon' && j.part === 'apron-f').map((j) => [(j as { host: string }).host, (j as { end: string }).end]),
    );
    expect(ends).toEqual({ 'leg-fl': 'endB', 'leg-fr': 'endA' });
  });
});
