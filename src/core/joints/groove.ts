import type { GrooveJoint } from '../model.js';
import { roundUpTo } from '../units.js';
import { EPS, f, type JointContext, type JointResult } from './types.js';

export const DEFAULT_GROOVE_DEPTH = 1 / 4;
export const DEFAULT_GROOVE_OFFSET = 1 / 4;
export const DEFAULT_GROOVE_CLEARANCE = 1 / 16;

/**
 * Groove: one side of a panel fits into a groove in the host.
 * The panel's visible size is measured to the host's inside face, so that side grows by
 * the groove depth minus a small clearance.
 */
export function groove(j: GrooveJoint, ctx: JointContext): JointResult {
  const panel = ctx.part(j.panel);
  const host = ctx.part(j.host);
  const depth = j.depth ?? DEFAULT_GROOVE_DEPTH;
  const width = j.width ?? Math.max(roundUpTo(panel.thickness, 1 / 16), 1 / 8);
  const clearance = j.clearance ?? DEFAULT_GROOVE_CLEARANCE;
  const offset = j.offset ?? DEFAULT_GROOVE_OFFSET;

  const warnings: string[] = [];
  if (panel.thickness > width + EPS) warnings.push(`panel (${f(panel.thickness)}) is thicker than the groove (${f(width)})`);
  if (depth > host.thickness / 2 + EPS) warnings.push(`groove (${f(depth)} deep) is more than half the ${f(host.thickness)} host`);
  if (clearance >= depth - EPS) warnings.push(`clearance (${f(clearance)}) leaves nothing of the panel in the groove`);

  return {
    allowances: [{ part: j.panel, side: j.side, amount: depth - clearance }],
    features: [
      { part: j.host, kind: 'groove', label: `groove ${f(width)} wide × ${f(depth)} deep, ${f(offset)} from edge` },
    ],
    warnings,
    params: { depth, width, clearance, offset },
  };
}
