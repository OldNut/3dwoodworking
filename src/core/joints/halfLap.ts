import type { HalfLapCornerJoint, HalfLapCrossJoint, HalfLapTJoint } from '../model.js';
import { atLabel, EPS, f, type JointContext, type JointResult, type ResolvedPart } from './types.js';

/** Default lap depth: half the thinner part. */
function defaultDepth(a: ResolvedPart, b: ResolvedPart): number {
  return Math.min(a.thickness, b.thickness) / 2;
}

function depthWarnings(depth: number, ...parts: ResolvedPart[]): string[] {
  return parts
    .filter((p) => depth >= p.thickness - EPS)
    .map((p) => `lap (${f(depth)} deep) cuts all the way through ${p.part.name} (${f(p.thickness)})`);
}

/** Half-lap (corner): both parts run to the outside corner; each is cut away for the other's width. */
export function halfLapCorner(j: HalfLapCornerJoint, ctx: JointContext): JointResult {
  const a = ctx.part(j.a.part);
  const b = ctx.part(j.b.part);
  const depth = j.depth ?? defaultDepth(a, b);
  return {
    allowances: [
      { part: j.a.part, side: j.a.end, amount: 0 },
      { part: j.b.part, side: j.b.end, amount: 0 },
    ],
    features: [
      { part: j.a.part, kind: 'lap', side: j.a.end, label: `half-lap ${f(b.width)} long × ${f(depth)} deep` },
      { part: j.b.part, kind: 'lap', side: j.b.end, label: `half-lap ${f(a.width)} long × ${f(depth)} deep` },
    ],
    warnings: depthWarnings(depth, a, b),
    params: { depth },
  };
}

/**
 * Half-lap (T): the end of the joining part laps across the host's full width.
 * Visible length is measured to the host's near edge, so the part grows by the host's width.
 */
export function halfLapT(j: HalfLapTJoint, ctx: JointContext): JointResult {
  const part = ctx.part(j.part);
  const host = ctx.part(j.host);
  const depth = j.depth ?? defaultDepth(part, host);
  return {
    allowances: [{ part: j.part, side: j.end, amount: host.width }],
    features: [
      { part: j.part, kind: 'lap', side: j.end, label: `half-lap ${f(host.width)} long × ${f(depth)} deep` },
      { part: j.host, kind: 'lap', label: `half-lap notch ${f(part.width)} wide × ${f(depth)} deep${atLabel(j.at)}` },
    ],
    warnings: depthWarnings(depth, part, host),
    params: { depth },
  };
}

/** Half-lap (cross): two parts cross mid-span; each gets a notch the width of the other. No length change. */
export function halfLapCross(j: HalfLapCrossJoint, ctx: JointContext): JointResult {
  const a = ctx.part(j.a.part);
  const b = ctx.part(j.b.part);
  const depth = j.depth ?? defaultDepth(a, b);
  return {
    allowances: [],
    features: [
      { part: j.a.part, kind: 'lap', label: `half-lap notch ${f(b.width)} wide × ${f(depth)} deep${atLabel(j.a.at)}` },
      { part: j.b.part, kind: 'lap', label: `half-lap notch ${f(a.width)} wide × ${f(depth)} deep${atLabel(j.b.at)}` },
    ],
    warnings: depthWarnings(depth, a, b),
    params: { depth },
  };
}
