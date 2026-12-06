// Work out how two placed parts meet (T, corner, cross, panel edge) and which joints fit.

import type { Joint, Part } from './model.js';
import {
  distanceFromEndA,
  overlapExtents,
  placePart,
  sidePlanes,
  type BoxSide,
  type Placement,
  type SidePlane,
} from './placement.js';
import type { StockItem } from './stock.js';
import { roundTo } from './units.js';

/** Contact tolerance: faces within 1/64" count as touching. */
export const CONTACT_TOLERANCE = 1 / 64;

export interface PartGeometry {
  id: string;
  name: string;
  placement: Placement;
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type JointDraft = DistributiveOmit<Joint, 'id'>;

export interface Suggestion {
  label: string;
  joint: JointDraft;
}

export interface Connection {
  relation: 'apart' | 'touch' | 'overlap';
  /** Plain description, e.g. "Front apron's end A meets the face of Leg". */
  description: string;
  suggestions: Suggestion[];
}

/** Place a part using its visible size. Undefined for a sheet part with no width. */
export function partGeometry(part: Part, stock: StockItem): PartGeometry | undefined {
  const width = part.width ?? stock.width;
  if (width === undefined) return undefined;
  return {
    id: part.id,
    name: part.name,
    placement: placePart({ length: part.length, thickness: stock.thickness, width }, part.position, part.rotation),
  };
}

type SideKind = 'end' | 'edge' | 'face';
const kindOf = (s: BoxSide): SideKind => (s.startsWith('end') ? 'end' : s.startsWith('edge') ? 'edge' : 'face');
const endName = (s: BoxSide) => (s === 'endA' ? 'end A' : s === 'endB' ? 'end B' : s === 'edgeA' ? 'edge A' : s === 'edgeB' ? 'edge B' : 'face');
const tidy = (x: number) => roundTo(x, 1 / 64) + 0;

/** Distance from the host's end A to the nearest edge of a range along the host's length axis. */
function atOnHost(host: Placement, lo: number, hi: number): number {
  const d1 = distanceFromEndA(host, lo);
  const d2 = distanceFromEndA(host, hi);
  return tidy(Math.max(0, Math.min(d1, d2)));
}

export function suggestJoints(a: PartGeometry, b: PartGeometry, tol = CONTACT_TOLERANCE): Connection {
  const { lo, hi, extent } = overlapExtents(a.placement.box, b.placement.box);
  if (extent.some((e) => e < -tol)) {
    return { relation: 'apart', description: `${a.name} and ${b.name} don't touch.`, suggestions: [] };
  }
  const touching = ([0, 1, 2] as const).filter((i) => Math.abs(extent[i]) <= tol);
  if (touching.length > 1) {
    return {
      relation: 'apart',
      description: `${a.name} and ${b.name} only touch along a line or corner. Move them so faces meet.`,
      suggestions: [],
    };
  }
  if (touching.length === 1) return touchConnection(a, b, touching[0]!, lo, hi, tol);
  return overlapConnection(a, b, lo, hi, tol);
}

function facingSide(p: PartGeometry, axis: number, at: number, sign: 1 | -1, tol: number): SidePlane | undefined {
  return sidePlanes(p.placement).find((s) => s.axis === axis && s.sign === sign && Math.abs(s.at - at) <= tol);
}

function touchConnection(
  a: PartGeometry,
  b: PartGeometry,
  axis: 0 | 1 | 2,
  lo: [number, number, number],
  hi: [number, number, number],
  tol: number,
): Connection {
  const c = (lo[axis] + hi[axis]) / 2;
  const aSign: 1 | -1 = Math.abs(a.placement.box.max[axis] - c) <= tol ? 1 : -1;
  const sa = facingSide(a, axis, c, aSign, tol);
  const sb = facingSide(b, axis, c, (-aSign) as 1 | -1, tol);
  if (!sa || !sb) return { relation: 'touch', description: `${a.name} and ${b.name} touch.`, suggestions: [] };

  const ka = kindOf(sa.side);
  const kb = kindOf(sb.side);

  // End into a face or edge: T joints.
  if (ka === 'end' && kb !== 'end') return tConnection(a, sa, b, kb, lo, hi);
  if (kb === 'end' && ka !== 'end') return tConnection(b, sb, a, ka, lo, hi);

  if (ka === 'end' && kb === 'end') {
    return { relation: 'touch', description: `${a.name} and ${b.name} meet end to end. There's no joint for that yet.`, suggestions: [] };
  }
  // A panel's edge against a face: groove.
  if (ka === 'edge' && kb === 'face') return grooveConnection(a, sa, b);
  if (kb === 'edge' && ka === 'face') return grooveConnection(b, sb, a);

  return {
    relation: 'touch',
    description:
      ka === 'face' && kb === 'face'
        ? `${a.name} and ${b.name} are face to face. No joint needed (glue-ups come later).`
        : `${a.name} and ${b.name} meet edge to edge. Edge glue-ups come later.`,
    suggestions: [],
  };
}

function tConnection(
  joiner: PartGeometry,
  side: SidePlane,
  host: PartGeometry,
  hostKind: SideKind,
  lo: [number, number, number],
  hi: [number, number, number],
): Connection {
  const end = side.side as 'endA' | 'endB';
  const into = hostKind === 'edge' ? 'edge' : 'face';
  const hp = host.placement;
  const ax = hp.lengthDir.axis;
  const at = atOnHost(hp, lo[ax], hi[ax]);
  const base = { part: joiner.id, end, host: host.id, into, at } as const;
  return {
    relation: 'touch',
    description: `${joiner.name}'s ${endName(end)} meets the ${hostKind} of ${host.name}.`,
    suggestions: [
      { label: 'Butt', joint: { type: 'butt', ...base } },
      { label: 'Mortise & tenon', joint: { type: 'mortise-tenon', ...base } },
      { label: 'Mortise & tenon (through)', joint: { type: 'mortise-tenon', ...base, through: true } },
      { label: 'Dado', joint: { type: 'dado', ...base } },
      { label: 'Groove (panel end)', joint: { type: 'groove', panel: joiner.id, side: end, host: host.id } },
    ],
  };
}

function grooveConnection(panel: PartGeometry, side: SidePlane, host: PartGeometry): Connection {
  const s = side.side as 'edgeA' | 'edgeB';
  return {
    relation: 'touch',
    description: `${panel.name}'s ${endName(s)} meets the face of ${host.name}.`,
    suggestions: [{ label: 'Groove', joint: { type: 'groove', panel: panel.id, side: s, host: host.id } }],
  };
}

/** Which end(s) of a part an overlap range along its length reaches. */
function endsReached(p: Placement, lo: [number, number, number], hi: [number, number, number], tol: number) {
  const ax = p.lengthDir.axis;
  const d1 = distanceFromEndA(p, lo[ax]);
  const d2 = distanceFromEndA(p, hi[ax]);
  const near = Math.min(d1, d2);
  const far = Math.max(d1, d2);
  return { a: near <= tol, b: far >= p.dims.length - tol, near, far };
}

function overlapConnection(
  a: PartGeometry,
  b: PartGeometry,
  lo: [number, number, number],
  hi: [number, number, number],
  tol: number,
): Connection {
  const ra = endsReached(a.placement, lo, hi, tol);
  const rb = endsReached(b.placement, lo, hi, tol);
  if ((ra.a && ra.b) || (rb.a && rb.b)) {
    return {
      relation: 'overlap',
      description: `${a.name} and ${b.name} overlap along a whole part. Move them so they meet at a corner, a T or a cross.`,
      suggestions: [],
    };
  }
  const endOf = (r: { a: boolean; b: boolean }) => (r.a ? 'endA' : r.b ? 'endB' : undefined);
  const ea = endOf(ra);
  const eb = endOf(rb);

  if (ea && eb) {
    const ca = { part: a.id, end: ea } as const;
    const cb = { part: b.id, end: eb } as const;
    return {
      relation: 'overlap',
      description: `${a.name} and ${b.name} meet at a corner.`,
      suggestions: [
        { label: 'Miter', joint: { type: 'miter', a: ca, b: cb } },
        { label: 'Half-lap (corner)', joint: { type: 'half-lap-corner', a: ca, b: cb } },
        { label: `Butt: ${a.name} runs to the corner`, joint: { type: 'butt-corner', a: ca, b: cb, overlap: 'a' } },
        { label: `Butt: ${b.name} runs to the corner`, joint: { type: 'butt-corner', a: ca, b: cb, overlap: 'b' } },
        { label: `Rabbet in ${a.name}`, joint: { type: 'rabbet', a: ca, b: cb, rabbeted: 'a' } },
        { label: `Rabbet in ${b.name}`, joint: { type: 'rabbet', a: ca, b: cb, rabbeted: 'b' } },
      ],
    };
  }
  if (ea || eb) {
    const [joiner, end, host]: [PartGeometry, 'endA' | 'endB', PartGeometry] = ea ? [a, ea, b] : [b, eb!, a];
    const hp = host.placement;
    const at = atOnHost(hp, lo[hp.lengthDir.axis], hi[hp.lengthDir.axis]);
    return {
      relation: 'overlap',
      description: `${joiner.name}'s ${endName(end)} laps over ${host.name}.`,
      suggestions: [{ label: 'Half-lap (T)', joint: { type: 'half-lap-t', part: joiner.id, end, host: host.id, at } }],
    };
  }
  return {
    relation: 'overlap',
    description: `${a.name} and ${b.name} cross.`,
    suggestions: [
      {
        label: 'Half-lap (cross)',
        joint: { type: 'half-lap-cross', a: { part: a.id, at: tidy(ra.near) }, b: { part: b.id, at: tidy(rb.near) } },
      },
    ],
  };
}
