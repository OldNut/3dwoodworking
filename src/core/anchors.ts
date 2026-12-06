// Joined ends follow their partner: when a part moves or resizes, the ends of parts joined to it
// move with the face they were sitting against, so aprons stretch when a leg moves.

import { partGeometry } from './connect.js';
import type { Joint, Project, Side } from './model.js';
import { sidePlanes, type Placement } from './placement.js';
import { StockLibrary } from './stock.js';
import { roundTo } from './units.js';

const TOL = 1 / 64;
const MIN_SIZE = 1 / 8;
const tidy = (x: number) => roundTo(x, 1 / 64) + 0;

/** An end or edge of `part` that sits against `host`. */
export interface Anchor {
  joint: string;
  part: string;
  side: Side;
  host: string;
}

export function jointAnchors(j: Joint): Anchor[] {
  switch (j.type) {
    case 'butt':
    case 'mortise-tenon':
    case 'dado':
    case 'half-lap-t':
      return [{ joint: j.id, part: j.part, side: j.end, host: j.host }];
    case 'butt-corner':
    case 'rabbet':
    case 'miter':
    case 'half-lap-corner':
      return [
        { joint: j.id, part: j.a.part, side: j.a.end, host: j.b.part },
        { joint: j.id, part: j.b.part, side: j.b.end, host: j.a.part },
      ];
    case 'groove':
      return [{ joint: j.id, part: j.panel, side: j.side, host: j.host }];
    case 'half-lap-cross':
    case 'other':
    case 'hinge':
      return [];
  }
}

function placements(project: Project): Map<string, Placement> {
  const lib = new StockLibrary(project.stock);
  const out = new Map<string, Placement>();
  for (const part of project.parts) {
    const stock = lib.get(part.stock);
    const g = stock && partGeometry(part, stock);
    if (g) out.set(part.id, g.placement);
  }
  return out;
}

/** Which of the host's box faces (along the side's axis) this side of the part sits on, if any. */
export function anchoredBound(part: Placement, side: Side, host: Placement): 'min' | 'max' | undefined {
  const plane = sidePlanes(part).find((s) => s.side === side)!;
  if (Math.abs(plane.at - host.box.min[plane.axis]) <= TOL) return 'min';
  if (Math.abs(plane.at - host.box.max[plane.axis]) <= TOL) return 'max';
  return undefined;
}

/**
 * After `changed` parts were edited (from `before` to `after`), move the anchored ends of parts joined to them.
 * Parts that move this way can carry others along in turn. `after` is changed in place.
 * Returns the ids of parts that were adjusted.
 */
export function followAnchors(before: Project, after: Project, changed: string[]): string[] {
  const anchors = after.joints.flatMap(jointAnchors);
  const was = placements(before);
  const done = new Set(changed);
  const adjusted: string[] = [];
  const queue = [...changed];

  while (queue.length) {
    const hostId = queue.shift()!;
    const now = placements(after);
    const hostBefore = was.get(hostId);
    const hostAfter = now.get(hostId);
    if (!hostBefore || !hostAfter) continue;

    for (const a of anchors) {
      if (a.host !== hostId || done.has(a.part)) continue;
      const pBefore = was.get(a.part);
      const pNow = now.get(a.part);
      const part = after.parts.find((p) => p.id === a.part);
      if (!pBefore || !pNow || !part) continue;

      const bound = anchoredBound(pBefore, a.side, hostBefore);
      if (!bound) continue; // wasn't sitting against the host, so it doesn't follow
      const plane = sidePlanes(pBefore).find((s) => s.side === a.side)!;
      const target = hostAfter.box[bound][plane.axis];
      const currentPlane = sidePlanes(pNow).find((s) => s.side === a.side)!;
      if (Math.abs(target - currentPlane.at) < 1e-9) continue;

      const min = [...pNow.box.min] as [number, number, number];
      const max = [...pNow.box.max] as [number, number, number];
      if (currentPlane.sign > 0) max[plane.axis] = target;
      else min[plane.axis] = target;
      const size = max[plane.axis] - min[plane.axis];
      if (size < MIN_SIZE) continue;

      if (a.side === 'endA' || a.side === 'endB') part.length = tidy(size);
      else part.width = tidy(size);
      part.position = min.map(tidy) as [number, number, number];
      done.add(a.part);
      adjusted.push(a.part);
      queue.push(a.part);
    }
  }
  return adjusted;
}

const OPPOSITE: Record<Side, Side> = { endA: 'endB', endB: 'endA', edgeA: 'edgeB', edgeB: 'edgeA' };

/**
 * After parts turn (e.g. 180°), their end A and end B swap places. For joints on those parts, if the named
 * end no longer sits against its partner but the opposite end does, switch the joint to the opposite end.
 * `project` is changed in place.
 */
export function repairJointEnds(project: Project, partIds: string[]): void {
  const ids = new Set(partIds);
  const now = placements(project);
  const fits = (part: string, side: Side, host: string) => {
    const p = now.get(part);
    const h = now.get(host);
    return !!p && !!h && anchoredBound(p, side, h) !== undefined;
  };
  for (const j of project.joints) {
    if (j.type === 'hinge' && (ids.has(j.door) || ids.has(j.case))) {
      // Hinges sit on the door side nearest the case; after a half turn that's the opposite side.
      const door = now.get(j.door);
      const kase = now.get(j.case);
      if (door && kase) {
        const centre = [0, 1, 2].map((i) => (kase.box.min[i]! + kase.box.max[i]!) / 2);
        const dist = (side: Side) => {
          const plane = sidePlanes(door).find((x) => x.side === side)!;
          return Math.abs(plane.at - centre[plane.axis]!);
        };
        if (dist(OPPOSITE[j.side]) < dist(j.side) - 1e-9) j.side = OPPOSITE[j.side];
      }
      continue;
    }
    for (const a of jointAnchors(j)) {
      if (!ids.has(a.part) && !ids.has(a.host)) continue;
      if (fits(a.part, a.side, a.host) || !fits(a.part, OPPOSITE[a.side], a.host)) continue;
      const flipped = OPPOSITE[a.side];
      switch (j.type) {
        case 'butt':
        case 'mortise-tenon':
        case 'dado':
        case 'half-lap-t':
          j.end = flipped as 'endA' | 'endB';
          break;
        case 'groove':
          j.side = flipped;
          break;
        case 'butt-corner':
        case 'rabbet':
        case 'miter':
        case 'half-lap-corner':
          if (j.a.part === a.part && j.a.end === a.side) j.a.end = flipped as 'endA' | 'endB';
          else if (j.b.part === a.part && j.b.end === a.side) j.b.end = flipped as 'endA' | 'endB';
          break;
        case 'half-lap-cross':
        case 'other':
        case 'hinge':
          break;
      }
    }
  }
}
