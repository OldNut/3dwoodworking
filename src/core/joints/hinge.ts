import { CUP_DEPTH, HINGE_NAMES, hingedEdgeLength, hingeParams, LEAF_DEPTH } from '../hinges.js';
import type { HingeJoint } from '../model.js';
import { EPS, f, type Feature, type JointContext, type JointResult } from './types.js';

/** Hinge: no length change; mortises or cup bores in the cut list notes, and the hardware to buy. */
export function hinge(j: HingeJoint, ctx: JointContext): JointResult {
  const door = ctx.part(j.door);
  ctx.part(j.case);
  const edge = ctx.hingeEdge?.(j) ?? hingedEdgeLength(j.side, door);
  const p = hingeParams(j, edge);
  const features: Feature[] = [];
  const warnings: string[] = [];
  const plural = p.count === 1 ? '' : 's';
  const spacing = p.count > 1 ? `, ${f(p.fromEnds)} from the ends` : '';

  if (p.kind === 'butt' && j.mounting !== 'overlay') {
    const note = `${p.count} hinge mortise${plural} ${f(p.size)} long × ${f(LEAF_DEPTH)} deep${spacing}`;
    features.push({ part: j.door, kind: 'hinge', label: note });
    features.push({ part: j.case, kind: 'hinge', label: note });
  } else if (p.kind === 'european') {
    features.push({
      part: j.door,
      kind: 'hinge',
      label: `${p.count} × 35 mm cup bore${plural} ${f(CUP_DEPTH)} deep${p.count > 1 ? `, centers ${f(p.fromEnds)} from the ends` : ''}`,
    });
  } else {
    features.push({ part: j.door, kind: 'hinge', label: `${p.count} ${HINGE_NAMES[p.kind]} hinge${plural}${spacing}` });
  }

  if (p.count > 1 && 2 * p.fromEnds + p.count * p.size > edge + EPS) {
    warnings.push(`${p.count} hinges ${f(p.size)} long don't fit on the ${f(edge)} side`);
  }
  if (j.mounting === 'leaf' && (p.kind === 'european' || p.kind === 'barrel')) warnings.push(`${HINGE_NAMES[p.kind]} hinges don't suit a drop leaf; use butt or piano hinges underneath`);
  if (j.mounting === 'overlay' && p.kind === 'butt') warnings.push('butt hinges are for inset doors and lids; overlay doors usually use European cup hinges');

  return {
    allowances: [],
    features,
    warnings,
    params: {
      kind: p.kind,
      count: p.count,
      ...(p.size ? { size: p.size } : {}),
      fromEnds: p.fromEnds,
      ...(j.mounting === 'inset' ? { reveal: p.reveal } : { overlay: p.overlay }),
      maxAngle: p.maxAngle,
    },
  };
}

/** What to buy, e.g. `2 × butt hinge 2-1/2"`. */
export function hingeHardware(j: HingeJoint, edge: number): { qty: number; item: string } {
  const p = hingeParams(j, edge);
  switch (p.kind) {
    case 'butt':
      return { qty: p.count, item: `butt hinge ${f(p.size)}` };
    case 'no-mortise':
      return { qty: p.count, item: `no-mortise hinge ${f(p.size)}` };
    case 'piano':
      return { qty: 1, item: `piano hinge, cut to ${f(p.size)}` };
    case 'european':
      return {
        qty: p.count,
        item: `European cup hinge 35 mm, ${j.mounting === 'inset' ? 'inset' : p.overlay >= 0.5 - EPS ? 'full overlay' : 'half overlay'}`,
      };
    case 'barrel':
      return { qty: p.count, item: 'barrel hinge' };
  }
}
