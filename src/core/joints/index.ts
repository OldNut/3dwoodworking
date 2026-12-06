import type { Joint, Side } from '../model.js';
import { buttCorner, buttT } from './butt.js';
import { dado, rabbet } from './dadoRabbet.js';
import { groove } from './groove.js';
import { hinge } from './hinge.js';
import { other } from './other.js';
import { halfLapCorner, halfLapCross, halfLapT } from './halfLap.js';
import { miter } from './miter.js';
import { mortiseTenon } from './mortiseTenon.js';
import type { JointContext, JointResult } from './types.js';

export * from './types.js';
export { hingeHardware } from './hinge.js';

/** Work out a joint's allowances, features and warnings. */
export function evaluateJoint(joint: Joint, ctx: JointContext): JointResult {
  switch (joint.type) {
    case 'butt':
      return buttT(joint, ctx);
    case 'mortise-tenon':
      return mortiseTenon(joint, ctx);
    case 'dado':
      return dado(joint, ctx);
    case 'half-lap-t':
      return halfLapT(joint, ctx);
    case 'butt-corner':
      return buttCorner(joint, ctx);
    case 'rabbet':
      return rabbet(joint, ctx);
    case 'miter':
      return miter(joint, ctx);
    case 'half-lap-corner':
      return halfLapCorner(joint, ctx);
    case 'half-lap-cross':
      return halfLapCross(joint, ctx);
    case 'groove':
      return groove(joint, ctx);
    case 'other':
      return other(joint, ctx);
    case 'hinge':
      return hinge(joint, ctx);
  }
}

/** Every part id a joint refers to. */
export function jointParts(joint: Joint): string[] {
  switch (joint.type) {
    case 'butt':
    case 'mortise-tenon':
    case 'dado':
    case 'half-lap-t':
      return [joint.part, joint.host];
    case 'butt-corner':
    case 'rabbet':
    case 'miter':
    case 'half-lap-corner':
    case 'half-lap-cross':
      return [joint.a.part, joint.b.part];
    case 'groove':
      return [joint.panel, joint.host];
    case 'other':
      return [joint.a.part, joint.b.part];
    case 'hinge':
      return [joint.door, joint.case];
  }
}

/** Human name for a joint type. */
export const JOINT_NAMES: Record<Joint['type'], string> = {
  butt: 'Butt',
  'mortise-tenon': 'Mortise & tenon',
  dado: 'Dado',
  'half-lap-t': 'Half-lap (T)',
  'butt-corner': 'Butt (corner)',
  rabbet: 'Rabbet',
  miter: 'Miter',
  'half-lap-corner': 'Half-lap (corner)',
  'half-lap-cross': 'Half-lap (cross)',
  groove: 'Groove',
  other: 'Other',
  hinge: 'Hinge',
};

/** The part sides a joint claims (each side of a part can have only one joint). */
export function jointSides(joint: Joint): Array<{ part: string; side: Side }> {
  switch (joint.type) {
    case 'butt':
    case 'mortise-tenon':
    case 'dado':
    case 'half-lap-t':
      return [{ part: joint.part, side: joint.end }];
    case 'butt-corner':
    case 'rabbet':
    case 'miter':
    case 'half-lap-corner':
      return [
        { part: joint.a.part, side: joint.a.end },
        { part: joint.b.part, side: joint.b.end },
      ];
    case 'half-lap-cross':
      return [];
    case 'groove':
      return [{ part: joint.panel, side: joint.side }];
    case 'other':
    case 'hinge':
      return [];
  }
}
