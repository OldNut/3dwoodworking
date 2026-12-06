import type { MiterJoint } from '../model.js';
import { EPS, f, type JointContext, type JointResult } from './types.js';

/** Miter (corner): both parts run to the outside corner (cut length is long point to long point). */
export function miter(j: MiterJoint, ctx: JointContext): JointResult {
  const a = ctx.part(j.a.part);
  const b = ctx.part(j.b.part);
  const angle = j.angle ?? 45;

  const warnings: string[] = [];
  if (Math.abs(a.width - b.width) > EPS) {
    warnings.push(`mitered parts are different widths (${f(a.width)} and ${f(b.width)}); the corner won't line up`);
  }
  if (angle <= 0 || angle >= 90) warnings.push(`miter angle ${angle}° should be between 0° and 90°`);

  const label = `miter ${angle}°`;
  return {
    allowances: [
      { part: j.a.part, side: j.a.end, amount: 0 },
      { part: j.b.part, side: j.b.end, amount: 0 },
    ],
    features: [
      { part: j.a.part, kind: 'miter', side: j.a.end, label },
      { part: j.b.part, kind: 'miter', side: j.b.end, label },
    ],
    warnings,
    params: { angle },
  };
}
