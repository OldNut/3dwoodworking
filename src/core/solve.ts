// Turns a project into solved parts: visible sizes + joint allowances → cut sizes.

import { hingeSetup } from './hinges.js';
import { evaluateJoint, JOINT_NAMES, jointParts, type Feature, type JointResult, type ResolvedPart } from './joints/index.js';
import type { HingeJoint, Joint, Part, Project, Side } from './model.js';
import { buildShapes, geometryIssues, jointLocation, visiblePlacements, type PartShape } from './shapes.js';
import { fitsOnSheet, maxBoardLength, StockLibrary, type StockItem } from './stock.js';
import { formatInches } from './units.js';

const EPS = 1e-9;

export interface SideAllowance {
  amount: number;
  joint: string;
}

export interface SolvedPart {
  part: Part;
  stock: StockItem;
  species?: string;
  thickness: number;
  /** Visible width. */
  width: number;
  /** Visible length. */
  length: number;
  cutWidth: number;
  cutLength: number;
  allowances: Partial<Record<Side, SideAllowance>>;
  features: Feature[];
}

export interface Issue {
  level: 'error' | 'warning';
  message: string;
  part?: string;
  joint?: string;
}

export interface SolvedProject {
  project: Project;
  library: StockLibrary;
  parts: SolvedPart[];
  joints: Map<string, JointResult>;
  /** Real shape of each part (body, tenons, cuts), for the 3D view. */
  shapes: Map<string, PartShape>;
  issues: Issue[];
}

const SIDE_NAMES: Record<Side, string> = { endA: 'end A', endB: 'end B', edgeA: 'edge A', edgeB: 'edge B' };

export function solve(project: Project): SolvedProject {
  const library = new StockLibrary(project.stock);
  const issues: Issue[] = [];
  const resolved = new Map<string, ResolvedPart>();
  const partIds = new Set(project.parts.map((p) => p.id));

  // 1. Look up stock and base sizes.
  for (const part of project.parts) {
    const stock = library.get(part.stock);
    if (!stock) {
      issues.push({ level: 'error', part: part.id, message: `${part.name}: unknown stock "${part.stock}"` });
      continue;
    }
    const width = part.width ?? stock.width;
    if (width === undefined) {
      issues.push({ level: 'error', part: part.id, message: `${part.name}: sheet-goods parts need a width` });
      continue;
    }
    if (part.length <= EPS || width <= EPS) {
      issues.push({ level: 'error', part: part.id, message: `${part.name}: length and width must be more than zero` });
      continue;
    }
    resolved.set(part.id, { part, stock, thickness: stock.thickness, width, length: part.length });
  }

  const placed = new Set(project.parts.filter((p) => p.position !== undefined).map((p) => p.id));
  const visible = visiblePlacements(project, library);

  // 2. Evaluate joints.
  const allowances = new Map<string, Partial<Record<Side, SideAllowance>>>();
  const features = new Map<string, Feature[]>();
  const joints = new Map<string, JointResult>();
  const ctx = {
    part(id: string): ResolvedPart {
      const p = resolved.get(id);
      if (!p) throw new Error(`part "${id}" is not available`);
      return p;
    },
    hingeEdge(j: HingeJoint): number | undefined {
      return j.mounting === 'leaf' ? hingeSetup(project, j, visible)?.edge : undefined;
    },
  };

  for (const joint of project.joints) {
    const label = `${JOINT_NAMES[joint.type]} joint "${joint.id}"`;
    const refs = jointParts(joint);
    const missing = refs.filter((id) => !partIds.has(id));
    if (missing.length) {
      issues.push({ level: 'error', joint: joint.id, message: `${label} refers to missing part "${missing.join('", "')}"` });
      continue;
    }
    if (refs[0] === refs[1]) {
      issues.push({ level: 'error', joint: joint.id, message: `${label} joins part "${refs[0]}" to itself` });
      continue;
    }
    if (refs.some((id) => !resolved.has(id))) continue; // that part already has an error

    const located = withLocation(joint, placed, visible);
    const result = evaluateJoint(located, ctx);
    if ('at' in located && located.at !== undefined) result.params.at = located.at;
    joints.set(joint.id, result);
    for (const w of result.warnings) issues.push({ level: 'warning', joint: joint.id, message: `${label}: ${w}` });

    for (const a of result.allowances) {
      const sides = allowances.get(a.part) ?? {};
      const existing = sides[a.side];
      if (existing) {
        const name = resolved.get(a.part)!.part.name;
        issues.push({
          level: 'error',
          joint: joint.id,
          part: a.part,
          message:
            `${name}: ${SIDE_NAMES[a.side]} has two joints, ` +
            `${JOINT_NAMES[project.joints.find((x) => x.id === existing.joint)!.type]} ("${existing.joint}") and ` +
            `${JOINT_NAMES[joint.type]} ("${joint.id}"). Only the first one counts; delete the one you don't want.`,
        });
        continue;
      }
      sides[a.side] = { amount: a.amount, joint: joint.id };
      allowances.set(a.part, sides);
    }
    for (const feat of result.features) {
      const list = features.get(feat.part) ?? [];
      list.push(feat);
      features.set(feat.part, list);
    }
  }

  // 3. Cut sizes.
  const parts: SolvedPart[] = [];
  for (const r of resolved.values()) {
    const sides = allowances.get(r.part.id) ?? {};
    const add = (s: Side) => sides[s]?.amount ?? 0;
    const cutLength = r.length + add('endA') + add('endB');
    const cutWidth = r.width + add('edgeA') + add('edgeB');
    const name = r.part.name;
    const species = r.part.species ?? project.settings.defaultSpecies?.[r.stock.category];

    if (cutLength <= EPS || cutWidth <= EPS) {
      issues.push({ level: 'error', part: r.part.id, message: `${name}: joints leave nothing to cut (${formatInches(cutWidth)} × ${formatInches(cutLength)})` });
      continue;
    }

    if (r.stock.category === 'sheet') {
      if (!fitsOnSheet(r.stock, cutWidth, cutLength)) {
        issues.push({ level: 'warning', part: r.part.id, message: `${name}: ${formatInches(cutWidth)} × ${formatInches(cutLength)} doesn't fit on any ${r.stock.name} sheet size` });
      }
    } else {
      const maxLen = maxBoardLength(r.stock);
      if (maxLen !== undefined && cutLength > maxLen + EPS) {
        issues.push({ level: 'warning', part: r.part.id, message: `${name}: ${formatInches(cutLength)} is longer than the longest ${r.stock.name} sold (${maxLen / 12}')` });
      }
      if (r.stock.width !== undefined && cutWidth > r.stock.width + EPS) {
        issues.push({ level: 'warning', part: r.part.id, message: `${name}: ${formatInches(cutWidth)} is wider than a ${r.stock.name} (${formatInches(r.stock.width)})` });
      }
    }

    parts.push({
      part: r.part,
      stock: r.stock,
      ...(species !== undefined ? { species } : {}),
      thickness: r.thickness,
      width: r.width,
      length: r.length,
      cutWidth,
      cutLength,
      allowances: sides,
      features: features.get(r.part.id) ?? [],
    });
  }

  // 4. Shapes and checks that need to know where parts sit.
  const allowanceMap = new Map(parts.map((p) => [p.part.id, p.allowances]));
  const shapeInput = { project, library, allowances: allowanceMap, joints };
  const shapeResult = buildShapes(shapeInput);
  const names = (id: string) => resolved.get(id)?.part.name ?? id;
  for (const { kind, ...gi } of geometryIssues(shapeInput, shapeResult, names)) {
    // "Apart" only means something once both parts have been placed in 3D.
    if (kind === 'apart' && !jointParts(project.joints.find((j) => j.id === gi.joint)!).every((id) => placed.has(id))) continue;
    issues.push({ level: 'warning', ...gi });
  }

  return { project, library, parts, joints, shapes: shapeResult.shapes, issues };
}

/**
 * Fill in where a joint sits along its host (for notes) from the 3D layout, when both parts have been placed
 * and the joint doesn't give a location itself.
 */
function withLocation(joint: Joint, placed: Set<string>, visible: ReturnType<typeof visiblePlacements>): Joint {
  if (!jointParts(joint).every((id) => placed.has(id))) return joint;
  const loc = jointLocation(joint, visible);
  if (!loc) return joint;
  if (joint.type === 'half-lap-cross') {
    return {
      ...joint,
      a: { ...joint.a, at: joint.a.at ?? loc.atA },
      b: { ...joint.b, at: joint.b.at ?? loc.atB },
    };
  }
  if ('at' in loc && 'host' in joint && joint.type !== 'groove') return { ...joint, at: joint.at ?? loc.at };
  return joint;
}
