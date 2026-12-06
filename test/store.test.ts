import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { FLOOR, parseProject, snapBox, snapCoordinate, solve } from '../src/core/index.js';
import { useStore } from '../src/ui/store.js';

const bookcase = () => parseProject(readFileSync(new URL('../fixtures/bookcase.json', import.meta.url), 'utf8'));

describe('adding a joint where one already is', () => {
  beforeEach(() => useStore.getState().replaceProject(bookcase(), null));

  it('replaces the old joint on that end instead of leaving two', () => {
    const s = useStore.getState();
    s.addJoint({ type: 'miter', a: { part: 'side-l', end: 'endB' }, b: { part: 'top', end: 'endA' } });
    const { project, notice } = useStore.getState();
    expect(project.joints.find((j) => j.id === 'rab-l')).toBeUndefined();
    expect(project.joints.filter((j) => j.type === 'miter')).toHaveLength(1);
    expect(notice).toBe('Replaced Rabbet with Miter.');
    expect(solve(project).issues.filter((i) => i.level === 'error')).toEqual([]);
  });

  it('is one undo step', () => {
    const s = useStore.getState();
    s.addJoint({ type: 'butt', part: 'shelf-1', end: 'endA', host: 'side-l' });
    useStore.getState().undo();
    expect(useStore.getState().project).toEqual(bookcase());
  });
});

describe('snapping', () => {
  const other = { min: [0, 0, 0] as [number, number, number], max: [10, 30, 1.5] as [number, number, number] };

  it('reports which part and the floor it snapped to', () => {
    const moving = { min: [10.2, 0.3, 4] as [number, number, number], max: [12, 2, 5] as [number, number, number] };
    const r = snapBox(moving, [other], 0.5);
    expect(r.hits).toEqual([0, FLOOR]);
  });

  it('snaps a single face for resizing', () => {
    expect(snapCoordinate(29.8, 1, [other], 0.5)).toEqual({ value: 30, hit: 0 });
    expect(snapCoordinate(0.2, 1, [other], 0.1)).toEqual({ value: 0.2 });
  });
});
