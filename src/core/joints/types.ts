import type { Into, Part, Side, HingeJoint } from '../model.js';
import type { StockItem } from '../stock.js';
import { formatInches } from '../units.js';

/** A part with its stock looked up and its base (visible) dimensions known. */
export interface ResolvedPart {
  part: Part;
  stock: StockItem;
  thickness: number;
  /** Visible width, before any joint allowances. */
  width: number;
  /** Visible length, before any joint allowances. */
  length: number;
}

/** How much a joint adds to (+) or takes from (−) one side of a part. */
export interface Allowance {
  part: string;
  side: Side;
  amount: number;
}

export type FeatureKind = 'tenon' | 'mortise' | 'dado' | 'rabbet' | 'miter' | 'lap' | 'groove' | 'fastener' | 'hinge';

/** Something cut into (or done to) a part because of a joint. Feeds cut list notes and, later, geometry. */
export interface Feature {
  part: string;
  kind: FeatureKind;
  /** Shop note, e.g. `tenon 1/4" × 2" × 1" long`. */
  label: string;
  /** Set when the feature is at a particular end/edge of the part. */
  side?: Side;
}

export interface JointResult {
  allowances: Allowance[];
  features: Feature[];
  warnings: string[];
  /** The parameters actually used, defaults filled in (for display/inspection). */
  params: Record<string, number | string | boolean>;
}

export interface JointContext {
  part(id: string): ResolvedPart;
  /** Length of a hinge's hinged side, where it depends on where things sit (a drop leaf). */
  hingeEdge?(j: HingeJoint): number | undefined;
}

/** The depth a joining part can go into `host`: its thickness through the face, its width through the edge. */
export function depthInto(host: ResolvedPart, into: Into = 'face'): number {
  return into === 'edge' ? host.width : host.thickness;
}

/** Short inch formatter used in labels. */
export const f = (x: number): string => formatInches(x);

/** " at 12-1/2" from end A" when a location is given. */
export function atLabel(at: number | undefined): string {
  return at === undefined ? '' : ` at ${f(at)} from end A`;
}

export const EPS = 1e-9;
