import type { DadoJoint, RabbetJoint } from '../model.js';
import { roundTo } from '../units.js';
import { atLabel, depthInto, EPS, f, type JointContext, type JointResult } from './types.js';

/** Default dado depth: 1/3 of the host's thickness, to the nearest 1/16" (1/4" in 3/4" stock). */
export function defaultDadoDepth(hostDepth: number): number {
  return Math.max(roundTo(hostDepth / 3, 1 / 16), 1 / 16);
}

/** Default rabbet depth: 1/2 of the rabbeted part's thickness, to the nearest 1/16". */
export function defaultRabbetDepth(thickness: number): number {
  return Math.max(roundTo(thickness / 2, 1 / 16), 1 / 16);
}

/** Dado (T): the end of the joining part sits in a slot across the host. Length grows by the dado depth. */
export function dado(j: DadoJoint, ctx: JointContext): JointResult {
  const part = ctx.part(j.part);
  const host = ctx.part(j.host);
  const hostDepth = depthInto(host, j.into);
  const depth = j.depth ?? defaultDadoDepth(hostDepth);
  const width = part.thickness;

  const warnings: string[] = [];
  if (depth > hostDepth / 2 + EPS) warnings.push(`dado (${f(depth)} deep) is more than half the ${f(hostDepth)} host`);

  return {
    allowances: [{ part: j.part, side: j.end, amount: depth }],
    features: [{ part: j.host, kind: 'dado', label: `dado ${f(width)} wide × ${f(depth)} deep${atLabel(j.at)}` }],
    warnings,
    params: { depth, width },
  };
}

/**
 * Rabbet (corner): the rabbeted part runs to the outside corner; the other part sits in the rabbet,
 * so it's shortened by what's left of the rabbeted part's thickness.
 */
export function rabbet(j: RabbetJoint, ctx: JointContext): JointResult {
  const rab = j.rabbeted === 'a' ? j.a : j.b;
  const cap = j.rabbeted === 'a' ? j.b : j.a;
  const rabPart = ctx.part(rab.part);
  const capPart = ctx.part(cap.part);
  const depth = j.depth ?? defaultRabbetDepth(rabPart.thickness);
  const width = capPart.thickness;

  const warnings: string[] = [];
  if (depth >= rabPart.thickness - EPS) warnings.push(`rabbet (${f(depth)} deep) cuts all the way through the ${f(rabPart.thickness)} part`);

  return {
    allowances: [
      { part: rab.part, side: rab.end, amount: 0 },
      { part: cap.part, side: cap.end, amount: -(rabPart.thickness - depth) },
    ],
    features: [{ part: rab.part, kind: 'rabbet', side: rab.end, label: `rabbet ${f(width)} wide × ${f(depth)} deep` }],
    warnings,
    params: { rabbeted: j.rabbeted, depth, width },
  };
}
