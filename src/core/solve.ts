// Turns a project into solved parts: visible sizes + joint allowances → cut sizes.

import { evaluateJoint, JOINT_NAMES, jointParts, type Feature, type JointResult, type ResolvedPart } from './joints/index.js';
import type { Part, Project, Side } from './model.js';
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

    const result = evaluateJoint(joint, ctx);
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

  return { project, library, parts, joints, issues };
}
