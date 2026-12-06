// Templates: small generators that build an ordinary project (parts + joints) from a few sizes.
// Everything they make can be edited afterwards like any hand-built part.

import { nearestChisel, defaultTenonLength } from './joints/mortiseTenon.js';
import { partGeometry } from './connect.js';
import { PROJECT_FORMAT, PROJECT_VERSION, type Assembly, type Joint, type Part, type Project, type Vec3 } from './model.js';
import { StockLibrary, type StockItem } from './stock.js';
import { formatInches, roundDownTo } from './units.js';

export class TemplateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TemplateError';
  }
}

const EPS = 1e-9;

function stockOf(library: StockLibrary, id: string, what: string): StockItem {
  const s = library.get(id);
  if (!s) throw new TemplateError(`Unknown ${what} stock "${id}"`);
  return s;
}

/** Thickness and width of a board as it would stand (sheet goods have no fixed width). */
function boardWidth(stock: StockItem, what: string): number {
  if (stock.width === undefined) throw new TemplateError(`${what} needs board stock, not ${stock.name}`);
  return stock.width;
}

// ---- Table base ---------------------------------------------------------------

export interface TableBaseParams {
  name?: string;
  /** Overall width (left to right), including the top's overhang. */
  width: number;
  /** Overall depth (front to back), including the top's overhang. */
  depth: number;
  /** Overall height, floor to the top of the top. */
  height: number;
  legStock: string;
  apronStock: string;
  /** How far the aprons are set back from the outside faces of the legs. Default 1/4". */
  apronInset?: number;
  joint: 'mortise-tenon' | 'butt';
  /** Leave out for a base only. */
  top?: { stock: string; overhang: number };
}

export const TABLE_BASE_DEFAULTS: TableBaseParams = {
  name: 'Side table',
  width: 18,
  depth: 16,
  height: 24,
  legStock: 'construction-2x2',
  apronStock: 's4s-1x3',
  apronInset: 0.25,
  joint: 'mortise-tenon',
  top: { stock: 's4s-1x10', overhang: 1 },
};

export function tableBase(params: TableBaseParams): Project {
  const library = new StockLibrary([]);
  const leg = stockOf(library, params.legStock, 'leg');
  const apron = stockOf(library, params.apronStock, 'apron');
  const lt = leg.thickness; // leg size along X
  const lw = boardWidth(leg, 'A leg'); // leg size along Z
  const at = apron.thickness;
  const aw = boardWidth(apron, 'An apron');
  const inset = params.apronInset ?? 0.25;

  const top = params.top ? stockOf(library, params.top.stock, 'top') : undefined;
  const overhang = top ? params.top!.overhang : 0;
  const topT = top?.thickness ?? 0;
  const legH = params.height - topT;
  const fw = params.width - 2 * overhang; // leg footprint
  const fd = params.depth - 2 * overhang;
  const o = overhang;

  if (fw < 2 * lt + 1 || fd < 2 * lw + 1) throw new TemplateError('The table is too small for its legs and overhang.');
  if (legH < aw + 1) throw new TemplateError('The table is too short for its aprons.');
  if (inset + at > Math.min(lt, lw) + EPS) throw new TemplateError('The aprons are set back farther than the legs are thick.');

  const parts: Part[] = [];
  const legPart = (id: string, x: number, z: number): Part => ({
    id,
    name: 'Leg',
    stock: leg.id,
    length: legH,
    position: [x, 0, z],
    rotation: [0, 0, 1],
  });
  parts.push(
    legPart('leg-fl', o, o + fd - lw),
    legPart('leg-fr', o + fw - lt, o + fd - lw),
    legPart('leg-bl', o, o),
    legPart('leg-br', o + fw - lt, o),
  );
  const y = legH - aw;
  const apronPart = (id: string, name: string, length: number, position: Vec3, sideways: boolean): Part => ({
    id,
    name,
    stock: apron.id,
    length,
    position,
    rotation: sideways ? [1, 0, 1] : [1, 0, 0],
  });
  parts.push(
    apronPart('apron-f', 'Front apron', fw - 2 * lt, [o + lt, y, o + fd - inset - at], false),
    apronPart('apron-b', 'Back apron', fw - 2 * lt, [o + lt, y, o + inset], false),
    apronPart('apron-l', 'Side apron', fd - 2 * lw, [o + inset, y, o + lw], true),
    apronPart('apron-r', 'Side apron', fd - 2 * lw, [o + fw - inset - at, y, o + lw], true),
  );

  // Tenons from the front and side aprons meet inside the leg: keep each short of the other's path.
  const tenonT = nearestChisel(at / 3);
  const room = (legDepth: number) => roundDownTo(legDepth - inset - at / 2 - tenonT / 2, 1 / 16);
  const tenonAlongX = Math.min(defaultTenonLength(lt), room(lt)); // front/back aprons go into the leg along X
  const tenonAlongZ = Math.min(defaultTenonLength(lw), room(lw));
  if (params.joint === 'mortise-tenon' && Math.min(tenonAlongX, tenonAlongZ) < 1 / 4) {
    throw new TemplateError(`The legs are too thin for mortise and tenon with ${formatInches(inset)} set-back aprons; use butt joints.`);
  }

  const joints: Joint[] = [];
  const connect = (id: string, part: string, end: 'endA' | 'endB', host: string, alongX: boolean) => {
    if (params.joint === 'mortise-tenon') {
      joints.push({ id, type: 'mortise-tenon', part, end, host, tenonLength: alongX ? tenonAlongX : tenonAlongZ });
    } else {
      joints.push({ id, type: 'butt', part, end, host, fastener: 'pocket screws' });
    }
  };
  connect('j-f-l', 'apron-f', 'endA', 'leg-fl', true);
  connect('j-f-r', 'apron-f', 'endB', 'leg-fr', true);
  connect('j-b-l', 'apron-b', 'endA', 'leg-bl', true);
  connect('j-b-r', 'apron-b', 'endB', 'leg-br', true);
  connect('j-l-b', 'apron-l', 'endA', 'leg-bl', false);
  connect('j-l-f', 'apron-l', 'endB', 'leg-fl', false);
  connect('j-r-b', 'apron-r', 'endA', 'leg-br', false);
  connect('j-r-f', 'apron-r', 'endB', 'leg-fr', false);

  if (top) {
    // Boards glued up edge to edge across the depth, ripped to equal widths; sheet goods in one piece.
    const n = top.width === undefined ? 1 : Math.ceil(params.depth / top.width - EPS);
    const w = params.depth / n;
    for (let i = 0; i < n; i++) {
      parts.push({
        id: n === 1 ? 'top' : `top-${i + 1}`,
        name: n === 1 ? 'Top' : 'Top board',
        stock: top.id,
        length: params.width,
        width: w,
        position: [0, legH, i * w],
      });
    }
  }

  const assemblies: Assembly[] = [
    { id: 'base', name: 'Base', members: parts.filter((p) => p.id.startsWith('leg') || p.id.startsWith('apron')).map((p) => p.id) },
  ];
  const tops = parts.filter((p) => p.id.startsWith('top')).map((p) => p.id);
  if (tops.length) {
    assemblies.push({ id: 'top-asm', name: 'Top', members: tops });
    // The top sits on the aprons, held with fasteners.
    for (const apron of ['apron-f', 'apron-b', 'apron-l', 'apron-r']) {
      for (const t of tops) {
        const a = parts.find((p) => p.id === apron)!;
        const b = parts.find((p) => p.id === t)!;
        if (overlapsInPlan(a, b, library)) {
          joints.push({ id: `fix-${apron.slice(6)}-${t}`, type: 'other', a: { part: apron }, b: { part: t }, fastener: 'tabletop fasteners' });
        }
      }
    }
  }

  return {
    format: PROJECT_FORMAT,
    version: PROJECT_VERSION,
    name: params.name ?? 'Table',
    settings: { defaultSpecies: { construction: 'Pine', s4s: 'Poplar', sheet: 'Birch' } },
    stock: [],
    parts,
    joints,
    assemblies,
  };
}

/** Do two parts overlap when seen from above (so one can sit on the other)? */
function overlapsInPlan(a: Part, b: Part, library: StockLibrary): boolean {
  const ga = partGeometry(a, library.get(a.stock)!)!.placement.box;
  const gb = partGeometry(b, library.get(b.stock)!)!.placement.box;
  return [0, 2].every((i) => ga.min[i]! < gb.max[i]! - EPS && gb.min[i]! < ga.max[i]! - EPS);
}

// ---- Box ----------------------------------------------------------------------

export type BoxCorner = 'butt-corner' | 'rabbet' | 'miter';

export interface BoxParams {
  name?: string;
  /** Outside width (left to right). */
  width: number;
  /** Outside depth (front to back). */
  depth: number;
  /** Height of the sides. At most the board's width (narrower boards are ripped). */
  height: number;
  stock: string;
  corner: BoxCorner;
  /** A bottom panel in a groove in all four sides. Leave out for no bottom. */
  bottom?: { stock: string };
}

export const BOX_DEFAULTS: BoxParams = {
  name: 'Box',
  width: 12,
  depth: 8,
  height: 3.5,
  stock: 's4s-1x4',
  corner: 'rabbet',
  bottom: { stock: 'sheet-ply-1-4' },
};

export function box(params: BoxParams): Project {
  const library = new StockLibrary([]);
  const side = stockOf(library, params.stock, 'side');
  const t = side.thickness;
  const W = params.width;
  const D = params.depth;
  const H = params.height;
  if (side.width !== undefined && H > side.width + EPS) {
    throw new TemplateError(`A ${formatInches(H)} tall box needs boards wider than ${side.name} (${formatInches(side.width)}).`);
  }
  if (W < 2 * t + 1 || D < 2 * t + 1) throw new TemplateError('The box is too small for its sides.');

  const width = side.width !== undefined && Math.abs(H - side.width) < EPS ? undefined : H;
  const board = (id: string, name: string, length: number, position: Vec3, sideways: boolean): Part => ({
    id,
    name,
    stock: side.id,
    length,
    ...(width !== undefined ? { width } : {}),
    position,
    rotation: sideways ? [1, 0, 1] : [1, 0, 0],
  });
  const parts: Part[] = [
    board('front', 'Front', W, [0, 0, D - t], false),
    board('back', 'Back', W, [0, 0, 0], false),
    board('side-l', 'Side', D, [0, 0, 0], true),
    board('side-r', 'Side', D, [W - t, 0, 0], true),
  ];

  const joints: Joint[] = [];
  const corner = (id: string, a: string, aEnd: 'endA' | 'endB', b: string, bEnd: 'endA' | 'endB') => {
    const ends = { a: { part: a, end: aEnd }, b: { part: b, end: bEnd } };
    if (params.corner === 'butt-corner') joints.push({ id, type: 'butt-corner', ...ends, overlap: 'a' });
    else if (params.corner === 'rabbet') joints.push({ id, type: 'rabbet', ...ends, rabbeted: 'a' });
    else joints.push({ id, type: 'miter', ...ends });
  };
  // Front and back run the full width; the sides fit between (or meet them at a miter).
  corner('c-fl', 'front', 'endA', 'side-l', 'endB');
  corner('c-fr', 'front', 'endB', 'side-r', 'endB');
  corner('c-bl', 'back', 'endA', 'side-l', 'endA');
  corner('c-br', 'back', 'endB', 'side-r', 'endA');

  if (params.bottom) {
    const panel = stockOf(library, params.bottom.stock, 'bottom');
    const offset = 0.25;
    if (offset + panel.thickness > H - 0.25) throw new TemplateError('The box is too short for a bottom in a groove.');
    parts.push({
      id: 'bottom',
      name: 'Bottom',
      stock: panel.id,
      length: W - 2 * t,
      width: D - 2 * t,
      position: [t, offset, t],
    });
    joints.push(
      { id: 'g-l', type: 'groove', panel: 'bottom', side: 'endA', host: 'side-l' },
      { id: 'g-r', type: 'groove', panel: 'bottom', side: 'endB', host: 'side-r' },
      { id: 'g-b', type: 'groove', panel: 'bottom', side: 'edgeA', host: 'back' },
      { id: 'g-f', type: 'groove', panel: 'bottom', side: 'edgeB', host: 'front' },
    );
  }

  return {
    format: PROJECT_FORMAT,
    version: PROJECT_VERSION,
    name: params.name ?? 'Box',
    settings: { defaultSpecies: { s4s: 'Poplar', sheet: 'Birch' } },
    stock: [],
    parts,
    joints,
  };
}
