// The overall drawing: front, top and right side views to a common scale, an isometric view,
// overall dimensions and a title block, as one landscape US Letter sheet of SVG.

import { formatInches } from '../core/units.js';
import { projectView, VIEW_AXES, type PartMesh, type Segment, type Vec2, type Vec3, type View, type ViewName } from './views.js';

/** Printable area of a landscape Letter page inside 0.4" print margins. */
export const SHEET = { width: 10.2, height: 7.6 };

/** Scales a woodworker can measure with an ordinary ruler. */
export const SCALES = [1, 2, 4, 6, 8, 12, 16, 24, 32, 48];

export interface SheetOptions {
  title: string;
  /** Shown in the title block. */
  date: string;
  /** Draw hidden edges dashed. Default true. */
  hidden?: boolean;
  /** Door and lid swings, drawn as dashed arcs in the view that looks along the hinge pin. */
  swings?: Swing[];
}

export interface Swing {
  pivot: Vec3;
  /** Pin direction. */
  axis: Vec3;
  /** The free edge's path from shut to fully open. */
  points: Vec3[];
}

/** A swing's arc in one view, in that view's (u, v) coordinates, or undefined if seen edge-on. */
function swingIn(view: ViewName, sw: Swing): { pivot: Vec2; points: Vec2[] } | undefined {
  const { u, v, w } = VIEW_AXES[view];
  const d = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  if (Math.abs(d(sw.axis, w)) < 0.99) return undefined;
  const p = (q: Vec3): Vec2 => [d(q, u), d(q, v)];
  return { pivot: p(sw.pivot), points: sw.points.map(p) };
}

export interface SheetLayout {
  /** 1:N */
  scale: number;
  width: number;
  depth: number;
  height: number;
}

const INSET = 0.25; // from the border to the views
const TITLE_H = 0.55;
const GAP = 0.75; // between views, room for a dimension
const DIM_ROOM = 0.6; // left of and below the views
const MIN_ISO = 2.25;

const f = (x: number) => formatInches(x);

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const num = (x: number) => (Math.round(x * 10000) / 10000).toString();

class Svg {
  parts: string[] = [];
  line(a: Vec2, b: Vec2, cls: string) {
    this.parts.push(`<line class="${cls}" x1="${num(a[0])}" y1="${num(a[1])}" x2="${num(b[0])}" y2="${num(b[1])}"/>`);
  }
  text(x: number, y: number, s: string, cls: string, rotate = false) {
    const t = rotate ? ` transform="rotate(-90 ${num(x)} ${num(y)})"` : '';
    this.parts.push(`<text class="${cls}" x="${num(x)}" y="${num(y)}"${t}>${esc(s)}</text>`);
  }
  rect(x: number, y: number, w: number, h: number, cls: string) {
    this.parts.push(`<rect class="${cls}" x="${num(x)}" y="${num(y)}" width="${num(w)}" height="${num(h)}"/>`);
  }
  arrow(tip: Vec2, dir: Vec2) {
    const L = 0.09;
    const W = 0.03;
    const bx = tip[0] - dir[0] * L;
    const by = tip[1] - dir[1] * L;
    const p = (x: number, y: number) => `${num(x)},${num(y)}`;
    this.parts.push(
      `<polygon class="arrow" points="${p(tip[0], tip[1])} ${p(bx - dir[1] * W, by + dir[0] * W)} ${p(bx + dir[1] * W, by - dir[0] * W)}"/>`,
    );
  }
}

/** A view placed on paper: (u, v) in inches of wood → paper inches (y down). */
interface Placed {
  view: View;
  scale: number;
  /** Paper x of the view's min u. */
  x: number;
  /** Paper y of the view's min v (the bottom of the view). */
  y: number;
}

const toPaper = (p: Placed, q: Vec2): Vec2 => [p.x + (q[0] - p.view.min[0]) * p.scale, p.y - (q[1] - p.view.min[1]) * p.scale];
const size = (v: View): Vec2 => [v.max[0] - v.min[0], v.max[1] - v.min[1]];

function drawSegments(svg: Svg, p: Placed, segments: Segment[], hidden: boolean) {
  if (hidden) for (const s of segments) if (s.hidden) svg.line(toPaper(p, s.a), toPaper(p, s.b), 'hidden');
  for (const s of segments) if (!s.hidden) svg.line(toPaper(p, s.a), toPaper(p, s.b), 'edge');
}

/** Horizontal dimension below (offset > 0) or above the points a..b on paper, measuring `value`. */
function dimH(svg: Svg, x1: number, x2: number, yObj: number, yDim: number, value: number) {
  const ext = Math.sign(yDim - yObj) * 0.06;
  svg.line([x1, yObj + Math.sign(yDim - yObj) * 0.04], [x1, yDim + ext], 'dim');
  svg.line([x2, yObj + Math.sign(yDim - yObj) * 0.04], [x2, yDim + ext], 'dim');
  svg.line([x1, yDim], [x2, yDim], 'dim');
  svg.arrow([x1, yDim], [-1, 0]);
  svg.arrow([x2, yDim], [1, 0]);
  svg.text((x1 + x2) / 2, yDim - 0.04, f(value), 'dimtext');
}

/** Vertical dimension left of the points y1..y2 on paper. */
function dimV(svg: Svg, y1: number, y2: number, xObj: number, xDim: number, value: number) {
  const s = Math.sign(xDim - xObj);
  svg.line([xObj + s * 0.04, y1], [xDim + s * 0.06, y1], 'dim');
  svg.line([xObj + s * 0.04, y2], [xDim + s * 0.06, y2], 'dim');
  svg.line([xDim, y1], [xDim, y2], 'dim');
  svg.arrow([xDim, Math.min(y1, y2)], [0, -1]);
  svg.arrow([xDim, Math.max(y1, y2)], [0, 1]);
  svg.text(xDim - 0.04, (y1 + y2) / 2, f(value), 'dimtext', true);
}

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Plan {
  scale: number;
  front: { x: number; y: number };
  top: { x: number; y: number };
  right: { x: number; y: number };
  iso: Box;
}

/** Pick the largest ruler scale that fits the three views and still leaves room for the isometric view. */
function plan(width: number, depth: number, height: number, topExtra = 0): Plan {
  const left = INSET + DIM_ROOM;
  const right = SHEET.width - INSET;
  const top = INSET + 0.2;
  const bottom = SHEET.height - TITLE_H - INSET - DIM_ROOM;
  let fallback: Plan | undefined;
  for (const n of SCALES) {
    const s = 1 / n;
    const W = width * s;
    const D = depth * s;
    const H = height * s;
    const frontTop = bottom - H;
    const topTop = frontTop - GAP - topExtra * s - D;
    const sideX = left + W + GAP;
    const sideRight = sideX + D;
    const p: Plan = {
      scale: n,
      front: { x: left, y: bottom },
      top: { x: left, y: frontTop - GAP - topExtra * s },
      right: { x: sideX, y: bottom },
      iso: { x: 0, y: 0, w: 0, h: 0 },
    };
    fallback = p;
    if (topTop < top || sideRight + DIM_ROOM > right) continue;
    // The isometric view goes above the side view, or in a column right of it, whichever is bigger.
    const above: Box = { x: sideX, y: top, w: right - sideX, h: frontTop - GAP - top - 0.3 };
    const beside: Box = { x: sideRight + GAP, y: top, w: right - sideRight - GAP, h: bottom + DIM_ROOM - top };
    const best = Math.min(above.w, above.h) >= Math.min(beside.w, beside.h) ? above : beside;
    if (Math.min(best.w, best.h) < MIN_ISO) continue;
    p.iso = best;
    return p;
  }
  // Nothing fits with room for the iso view: use the smallest scale and tuck the iso view in the corner.
  const p = fallback!;
  p.iso = { x: SHEET.width - INSET - MIN_ISO, y: INSET, w: MIN_ISO, h: MIN_ISO };
  return p;
}

const STYLE = `
  .border { fill: none; stroke: #000; stroke-width: 0.02; }
  .rule { fill: none; stroke: #000; stroke-width: 0.01; }
  .edge { stroke: #000; stroke-width: 0.012; stroke-linecap: round; }
  .hidden { stroke: #555; stroke-width: 0.008; stroke-dasharray: 0.06 0.035; }
  .dim { stroke: #333; stroke-width: 0.005; }
  .swing { fill: none; stroke: #555; stroke-width: 0.007; stroke-dasharray: 0.04 0.03; }
  .arrow { fill: #333; }
  text { font-family: -apple-system, Helvetica, Arial, sans-serif; fill: #000; }
  .dimtext { font-size: 0.11px; text-anchor: middle; }
  .label { font-size: 0.1px; text-anchor: middle; letter-spacing: 0.01px; fill: #444; }
  .tb-title { font-size: 0.22px; font-weight: 600; }
  .tb-key { font-size: 0.075px; fill: #555; }
  .tb-val { font-size: 0.13px; }
`;

/** Build the sheet from part meshes (world coordinates, inches). */
export function drawingSheet(meshes: PartMesh[], options: SheetOptions): { svg: string; layout?: SheetLayout } {
  const svg = new Svg();
  const showHidden = options.hidden ?? true;
  let layout: SheetLayout | undefined;
  let scaleText = '—';

  if (meshes.length > 0) {
    const front = projectView(meshes, 'front');
    const top = projectView(meshes, 'top');
    const right = projectView(meshes, 'right');
    const iso = projectView(meshes, 'iso');
    const [width, height] = size(front);
    const depth = size(right)[0];
    const swings = options.swings ?? [];
    // Room under the top view for door arcs swinging out toward the front.
    const topArcs = swings.map((sw) => swingIn('top', sw)).filter((x) => !!x);
    const arcLow = Math.min(top.min[1], ...topArcs.flatMap((a) => a.points.map((q) => q[1])));
    const p = plan(width, depth, height, Math.max(0, top.min[1] - arcLow));
    const s = 1 / p.scale;
    layout = { scale: p.scale, width, depth, height };
    scaleText = `1:${p.scale}`;

    const pf: Placed = { view: front, scale: s, ...p.front };
    const pt: Placed = { view: top, scale: s, ...p.top };
    const pr: Placed = { view: right, scale: s, ...p.right };
    drawSegments(svg, pf, front.segments, showHidden);
    drawSegments(svg, pt, top.segments, showHidden);
    drawSegments(svg, pr, right.segments, showHidden);
    for (const [placed, name] of [
      [pf, 'front'],
      [pt, 'top'],
      [pr, 'right'],
    ] as const) {
      for (const sw of swings) {
        const arc = swingIn(name, sw);
        if (!arc) continue;
        const pts = arc.points.map((q) => toPaper(placed, q));
        svg.parts.push(`<polyline class="swing" points="${pts.map((q) => `${num(q[0])},${num(q[1])}`).join(' ')}"/>`);
        svg.line(toPaper(placed, arc.pivot), pts[pts.length - 1]!, 'swing');
      }
    }

    const W = width * s;
    const D = depth * s;
    const H = height * s;
    // Overall width under the front view, height left of it, depth under the side view.
    dimH(svg, pf.x, pf.x + W, pf.y, pf.y + 0.35, width);
    dimV(svg, pf.y, pf.y - H, pf.x, pf.x - 0.35, height);
    dimH(svg, pr.x, pr.x + D, pr.y, pr.y + 0.35, depth);

    svg.text(pf.x + W / 2, pf.y + 0.55, 'FRONT', 'label');
    svg.text(pt.x + W / 2, pt.y - D - 0.1, 'TOP', 'label');
    svg.text(pr.x + D / 2, pr.y + 0.55, 'RIGHT SIDE', 'label');

    // Isometric: fit to its box, not to scale.
    const [iw, ih] = size(iso);
    const box = p.iso;
    const room = 0.3;
    const k = Math.min((box.w - 0.1) / iw, (box.h - room) / ih);
    const pi: Placed = {
      view: iso,
      scale: k,
      x: box.x + (box.w - iw * k) / 2,
      y: box.y + (box.h - room) / 2 + (ih * k) / 2,
    };
    drawSegments(svg, pi, iso.segments, false);
    svg.text(pi.x + (iw * k) / 2, pi.y + 0.22, 'ISOMETRIC (NOT TO SCALE)', 'label');
  }

  // Border and title block.
  const tbY = SHEET.height - TITLE_H;
  svg.rect(0.01, 0.01, SHEET.width - 0.02, SHEET.height - 0.02, 'border');
  svg.line([0, tbY], [SHEET.width, tbY], 'rule');
  const cells: Array<[number, string, string]> = [
    [6.0, 'SCALE', scaleText],
    [7.0, 'UNITS', 'inches'],
    [8.0, 'DATE', options.date],
    [9.3, 'DRAWN WITH', 'WoodCAD'],
  ];
  svg.text(0.15, tbY + 0.36, options.title || 'Untitled project', 'tb-title');
  for (const [x, key, val] of cells) {
    svg.line([x - 0.12, tbY], [x - 0.12, SHEET.height], 'rule');
    svg.text(x, tbY + 0.17, key, 'tb-key');
    svg.text(x, tbY + 0.4, val, 'tb-val');
  }

  const out =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${SHEET.width}in" height="${SHEET.height}in" ` +
    `viewBox="0 0 ${SHEET.width} ${SHEET.height}"><style>${STYLE}</style>` +
    `<rect x="0" y="0" width="${SHEET.width}" height="${SHEET.height}" fill="#fff"/>${svg.parts.join('')}</svg>`;
  return { svg: out, layout };
}
