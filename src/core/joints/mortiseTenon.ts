import type { MortiseTenonJoint } from '../model.js';
import { roundTo } from '../units.js';
import { atLabel, depthInto, EPS, f, type JointContext, type JointResult } from './types.js';

/** Common mortise chisel sizes. Default tenon thickness snaps to the nearest one. */
export const CHISEL_SIZES = [1 / 4, 5 / 16, 3 / 8, 1 / 2] as const;

export const DEFAULT_SHOULDER = 1 / 4;
export const MAX_DEFAULT_TENON_LENGTH = 1.25;
/** Extra mortise depth beyond the tenon, so the tenon doesn't bottom out. */
export const MORTISE_CLEARANCE = 1 / 16;

export function nearestChisel(target: number): number {
  let best: number = CHISEL_SIZES[0];
  for (const size of CHISEL_SIZES) {
    if (Math.abs(size - target) < Math.abs(best - target) - EPS) best = size;
  }
  return best;
}

/** Default blind tenon length: 2/3 of the host depth (to 1/16"), at most 1-1/4". */
export function defaultTenonLength(hostDepth: number): number {
  return Math.min(roundTo((hostDepth * 2) / 3, 1 / 16), MAX_DEFAULT_TENON_LENGTH);
}

/** Mortise & tenon: the joining part gains a tenon on its end; the host gets a mortise. */
export function mortiseTenon(j: MortiseTenonJoint, ctx: JointContext): JointResult {
  const part = ctx.part(j.part);
  const host = ctx.part(j.host);
  const hostDepth = depthInto(host, j.into);
  const through = j.through ?? false;

  const thickness = j.tenonThickness ?? nearestChisel(part.thickness / 3);
  const shoulder = j.shoulder ?? DEFAULT_SHOULDER;
  const width = part.width - 2 * shoulder;
  const proud = through ? (j.proud ?? 0) : 0;
  const length = through ? hostDepth + proud : (j.tenonLength ?? defaultTenonLength(hostDepth));
  const mortiseDepth = through ? hostDepth : length + MORTISE_CLEARANCE;

  const warnings: string[] = [];
  if (width <= EPS) warnings.push(`tenon has no width: shoulders (${f(shoulder)}) are too big for a ${f(part.width)} wide part`);
  if (thickness >= part.thickness - EPS) warnings.push(`tenon (${f(thickness)}) is as thick as the part (${f(part.thickness)})`);
  if (!through && mortiseDepth >= hostDepth - EPS) {
    warnings.push(`mortise (${f(mortiseDepth)} deep) breaks through the ${f(hostDepth)} host; use a shorter tenon or a through tenon`);
  }

  const kind = through ? 'through ' : '';
  const proudNote = proud > EPS ? `, ${f(proud)} proud` : '';
  return {
    allowances: [{ part: j.part, side: j.end, amount: length }],
    features: [
      {
        part: j.part,
        kind: 'tenon',
        side: j.end,
        label: `${kind}tenon ${f(thickness)} × ${f(width)} × ${f(length)} long${proudNote}`,
      },
      {
        part: j.host,
        kind: 'mortise',
        label: through
          ? `through mortise ${f(thickness)} × ${f(width)}${atLabel(j.at)}`
          : `mortise ${f(thickness)} × ${f(width)} × ${f(mortiseDepth)} deep${atLabel(j.at)}`,
      },
    ],
    warnings,
    params: { through, tenonThickness: thickness, tenonWidth: width, tenonLength: length, shoulder, mortiseDepth, proud },
  };
}
