import type { ButtCornerJoint, ButtJoint } from '../model.js';
import { depthInto, type Feature, type JointContext, type JointResult } from './types.js';

/** Butt (T): the end butts against the host's face. No length change. */
export function buttT(j: ButtJoint, ctx: JointContext): JointResult {
  ctx.part(j.host); // must exist
  const features: Feature[] = [];
  if (j.fastener) features.push({ part: j.part, kind: 'fastener', label: `butt joint, ${j.fastener}`, side: j.end });
  return {
    allowances: [{ part: j.part, side: j.end, amount: 0 }],
    features,
    warnings: [],
    params: j.fastener ? { fastener: j.fastener } : {},
  };
}

/**
 * Butt (corner): one part runs to the outside corner, the other butts against it
 * and is shortened by the overlapping part's thickness.
 */
export function buttCorner(j: ButtCornerJoint, ctx: JointContext): JointResult {
  const over = j.overlap === 'a' ? j.a : j.b;
  const captured = j.overlap === 'a' ? j.b : j.a;
  const overPart = ctx.part(over.part);
  ctx.part(captured.part);
  const shorten = depthInto(overPart, j.into);
  const features: Feature[] = [];
  if (j.fastener) {
    features.push({ part: captured.part, kind: 'fastener', label: `butt joint, ${j.fastener}`, side: captured.end });
  }
  return {
    allowances: [
      { part: over.part, side: over.end, amount: 0 },
      { part: captured.part, side: captured.end, amount: -shorten },
    ],
    features,
    warnings: [],
    params: { overlap: j.overlap, into: j.into ?? 'face', ...(j.fastener ? { fastener: j.fastener } : {}) },
  };
}
