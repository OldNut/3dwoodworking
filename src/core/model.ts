// Project data model. All lengths are decimal inches.

import type { StockCategory, StockItem } from './stock.js';

export const PROJECT_FORMAT = 'woodcad-project';
export const PROJECT_VERSION = 1;

/**
 * The four sides of a part that a joint can change.
 * endA / endB change the length; edgeA / edgeB change the width.
 */
export type Side = 'endA' | 'endB' | 'edgeA' | 'edgeB';
export type EndSide = 'endA' | 'endB';
export const SIDES: readonly Side[] = ['endA', 'endB', 'edgeA', 'edgeB'];
export const END_SIDES: readonly EndSide[] = ['endA', 'endB'];

/**
 * Which face of the receiving part the joining part goes into.
 * 'face' → the depth available is the receiver's thickness; 'edge' → its width.
 */
export type Into = 'face' | 'edge';

export type Vec3 = [number, number, number];
/** Rotation as quarter turns (0–3) about world X, Y, Z, applied like a Three.js 'XYZ' Euler. */
export type QuarterTurns = [number, number, number];

export interface Part {
  id: string;
  name: string;
  /** Stock item id from the library. */
  stock: string;
  /** Visible length: what you see in the assembled piece. Cut length is calculated. */
  length: number;
  /** Visible width. Defaults to the stock width; required for sheet goods. */
  width?: number;
  /** Species/material, e.g. "Poplar". Defaults from project settings by category. */
  species?: string;
  /**
   * Where the part sits: the world position of its bounding box's minimum corner (inches, Y up).
   * A part's own axes are: length along X, thickness along Y, width along Z (a board lying flat).
   * Default [0, 0, 0].
   */
  position?: Vec3;
  /** Default [0, 0, 0] (lying flat, length along X). */
  rotation?: QuarterTurns;
  /** Left out of the 3D view (still in the cut list, drawings and joints). */
  hidden?: boolean;
}

// ---- Joints -------------------------------------------------------------

interface JointBase {
  id: string;
}

/** End-to-face (T) joints: the end of `part` goes into `host`. */
interface TJointBase extends JointBase {
  part: string;
  end: EndSide;
  host: string;
  /** Default 'face'. */
  into?: Into;
  /** Optional: where on the host, measured from the host's end A (for notes). */
  at?: number;
}

export interface ButtJoint extends TJointBase {
  type: 'butt';
  /** e.g. "pocket screws", "2 dowels". Shown in the cut list notes. */
  fastener?: string;
}

export interface MortiseTenonJoint extends TJointBase {
  type: 'mortise-tenon';
  /** Through tenon (goes all the way through the host). Default false. */
  through?: boolean;
  tenonThickness?: number;
  tenonLength?: number;
  /** Shoulder at each edge of the tenon (top and bottom). Default 1/4". */
  shoulder?: number;
  /** Through tenons only: how far the tenon sticks out past the host. Default 0. */
  proud?: number;
}

export interface DadoJoint extends TJointBase {
  type: 'dado';
  depth?: number;
}

export interface HalfLapTJoint extends TJointBase {
  type: 'half-lap-t';
  depth?: number;
}

export interface CornerEnd {
  part: string;
  end: EndSide;
}

/** Corner (L) joints: two part ends meet at a corner. Visible lengths are outside dimensions. */
interface CornerJointBase extends JointBase {
  a: CornerEnd;
  b: CornerEnd;
}

export interface ButtCornerJoint extends CornerJointBase {
  type: 'butt-corner';
  /** Which part runs to the outside corner; the other butts against it. */
  overlap: 'a' | 'b';
  /** Which face of the overlapping part the other butts against. Default 'face'. */
  into?: Into;
  fastener?: string;
}

export interface RabbetJoint extends CornerJointBase {
  type: 'rabbet';
  /** Which part gets the rabbet (it runs to the outside corner). */
  rabbeted: 'a' | 'b';
  depth?: number;
}

export interface MiterJoint extends CornerJointBase {
  type: 'miter';
  /** Default 45. */
  angle?: number;
}

export interface HalfLapCornerJoint extends CornerJointBase {
  type: 'half-lap-corner';
  depth?: number;
}

/** Cross (X) half-lap: two parts cross mid-span. No length change. */
export interface HalfLapCrossJoint extends JointBase {
  type: 'half-lap-cross';
  a: { part: string; at?: number };
  b: { part: string; at?: number };
  depth?: number;
}

/** A panel's side fits into a groove in `host` (box bottoms, frame-and-panel, backs). */
export interface GrooveJoint extends JointBase {
  type: 'groove';
  panel: string;
  side: Side;
  host: string;
  depth?: number;
  width?: number;
  /** Gap left at the bottom of the groove on this side. Default 1/16". */
  clearance?: number;
  /** Distance from the host's edge to the groove. Default 1/4". */
  offset?: number;
}

/**
 * Other: two parts fastened together without any cut, e.g. a top held to its aprons with figure-8 fasteners.
 * Changes no sizes; the fastener shows in the cut list notes.
 */
export interface OtherJoint extends JointBase {
  type: 'other';
  a: { part: string };
  b: { part: string };
  /** e.g. "figure-8 fasteners", "4 screws". */
  fastener?: string;
}

export type HingeKind = 'butt' | 'european' | 'piano' | 'barrel' | 'no-mortise';
export type HingeMounting = 'inset' | 'overlay' | 'lid' | 'leaf';
export const HINGE_KINDS: readonly HingeKind[] = ['butt', 'european', 'piano', 'barrel', 'no-mortise'];
export const HINGE_MOUNTINGS: readonly HingeMounting[] = ['inset', 'overlay', 'lid', 'leaf'];

/**
 * Hinge: `door` (a door, lid or drop-front) swings on `case`. The hinges sit on the door's `side`.
 * Changes no lengths by itself; "Fit to opening" sizes the door from the opening using the reveal or overlay.
 */
export interface HingeJoint extends JointBase {
  type: 'hinge';
  door: string;
  side: Side;
  case: string;
  /** Default: butt for inset doors and lids, european for overlay doors. */
  kind?: HingeKind;
  /**
   * inset: the door sits inside the opening; overlay: it covers the case front; lid: it sits on top; leaf: a drop
   * leaf level with a top, beside it, that swings down. For a leaf the hinged side is worked out from where it sits.
   */
  mounting: HingeMounting;
  /** Number of hinges. Default by the length of the hinged side (piano: 1). */
  count?: number;
  /** Distance from each end of the hinged side to the nearest hinge's end. */
  fromEnds?: number;
  /** Butt hinge leaf length. Default by the length of the hinged side. */
  size?: number;
  /** Inset: gap all round. Default 1/16". */
  reveal?: number;
  /** Overlay: how far the door covers the case on each side. Default 1/2" (full overlay). Lid: overhang, default 0. */
  overlay?: number;
  /** How far it opens, degrees. Default 105 (lids 95, leaves 90). */
  maxAngle?: number;
  /** Doors only: open toward the other face (e.g. a gate leg swinging out from beside a leg rather than in). */
  flip?: boolean;
}

export type Joint =
  | ButtJoint
  | MortiseTenonJoint
  | DadoJoint
  | HalfLapTJoint
  | ButtCornerJoint
  | RabbetJoint
  | MiterJoint
  | HalfLapCornerJoint
  | HalfLapCrossJoint
  | GrooveJoint
  | OtherJoint
  | HingeJoint;

export type JointType = Joint['type'];

export const JOINT_TYPES: readonly JointType[] = [
  'butt',
  'mortise-tenon',
  'dado',
  'half-lap-t',
  'butt-corner',
  'rabbet',
  'miter',
  'half-lap-corner',
  'half-lap-cross',
  'groove',
  'other',
  'hinge',
];

// ---- Project ------------------------------------------------------------

export interface ProjectSettings {
  /** Default species per stock category, e.g. { s4s: "Poplar" }. */
  defaultSpecies?: Partial<Record<StockCategory, string>>;
}

/**
 * A named group of parts (and other assemblies) handled as one piece: selected, moved, turned and copied
 * together. Members keep their own positions; an assembly has no position of its own.
 */
export interface Assembly {
  id: string;
  name: string;
  /** Part ids and assembly ids. Each belongs to at most one assembly. */
  members: string[];
  /** Everything in it is left out of the 3D view (still in the cut list, drawings and joints). */
  hidden?: boolean;
}

export interface Project {
  format: typeof PROJECT_FORMAT;
  version: typeof PROJECT_VERSION;
  name: string;
  settings: ProjectSettings;
  /** Additions to / overrides of the built-in stock library (matched by id). */
  stock: StockItem[];
  parts: Part[];
  joints: Joint[];
  /** Optional; files without assemblies leave it out. */
  assemblies?: Assembly[];
}
