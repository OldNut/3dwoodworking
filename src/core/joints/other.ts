import type { OtherJoint } from '../model.js';
import type { Feature, JointContext, JointResult } from './types.js';

/** Other: parts fastened together with no cuts (figure-8 fasteners, screws, glue blocks). No size change. */
export function other(j: OtherJoint, ctx: JointContext): JointResult {
  const a = ctx.part(j.a.part);
  const b = ctx.part(j.b.part);
  const features: Feature[] = [];
  if (j.fastener) {
    features.push({ part: j.a.part, kind: 'fastener', label: `${j.fastener} to ${b.part.name}` });
    features.push({ part: j.b.part, kind: 'fastener', label: `${j.fastener} to ${a.part.name}` });
  }
  return { allowances: [], features, warnings: [], params: j.fastener ? { fastener: j.fastener } : {} };
}
