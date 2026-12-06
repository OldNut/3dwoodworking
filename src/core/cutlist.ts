// Cut list: identical parts merged, grouped by stock and species, with shop notes and totals.

import { ancestors } from './assemblies.js';
import { hingeSetup } from './hinges.js';
import { visiblePlacements } from './shapes.js';
import { hingeHardware, type Feature } from './joints/index.js';
import type { SolvedPart, SolvedProject } from './solve.js';
import { STOCK_CATEGORIES, type StockItem } from './stock.js';
import { DISPLAY_DENOMINATOR, formatInches } from './units.js';

export interface CutListRow {
  qty: number;
  /** Distinct part names in this row, e.g. ["Front apron", "Back apron"]. */
  names: string[];
  partIds: string[];
  /** Outermost assemblies these parts belong to, e.g. ["Top"]. */
  assemblies: string[];
  thickness: number;
  width: number;
  length: number;
  notes: string[];
}

export interface SheetEstimate {
  /** Total part area, square inches. */
  area: number;
  sheetWidth: number;
  sheetLength: number;
  /** Area as a fraction of one sheet. */
  sheetsByArea: number;
}

export interface CutListSection {
  stock: StockItem;
  species?: string;
  rows: CutListRow[];
  /** Boards: total length of all pieces, inches. */
  totalLength?: number;
  /** Sheet goods: rough estimate by area (no layout). */
  sheet?: SheetEstimate;
}

export interface HardwareItem {
  qty: number;
  item: string;
}

export interface CutList {
  name: string;
  sections: CutListSection[];
  /** Things to buy besides wood (hinges), with quantities added up. */
  hardware: HardwareItem[];
}

/** Turn a part's joint features into shop notes, e.g. "tenon ..., both ends" or "2× mortise ...". */
export function featureNotes(features: Feature[]): string[] {
  const byLabel = new Map<string, Feature[]>();
  for (const feat of features) {
    const list = byLabel.get(feat.label) ?? [];
    list.push(feat);
    byLabel.set(feat.label, list);
  }
  const notes: string[] = [];
  for (const [label, list] of byLabel) {
    const ends = list.filter((x) => x.side === 'endA' || x.side === 'endB');
    if (ends.length === list.length && list.length === 2 && ends[0]!.side !== ends[1]!.side) {
      notes.push(`${label}, both ends`);
    } else if (ends.length === list.length && list.length === 1) {
      notes.push(`${label}, one end`);
    } else if (list.length > 1) {
      notes.push(`${list.length}× ${label}`);
    } else {
      notes.push(label);
    }
  }
  return notes;
}

const q = (x: number) => Math.round(x * DISPLAY_DENOMINATOR);

export function buildCutList(solved: SolvedProject): CutList {
  const sections = new Map<string, CutListSection>();
  const rowsByKey = new Map<string, CutListRow>();

  for (const sp of solved.parts) {
    const sectionKey = `${sp.stock.id}|${sp.species ?? ''}`;
    let section = sections.get(sectionKey);
    if (!section) {
      section = { stock: sp.stock, ...(sp.species !== undefined ? { species: sp.species } : {}), rows: [] };
      sections.set(sectionKey, section);
    }
    const notes = featureNotes(sp.features);
    const rowKey = [sectionKey, q(sp.thickness), q(sp.cutWidth), q(sp.cutLength), ...notes].join('|');
    let row = rowsByKey.get(rowKey);
    if (!row) {
      row = { qty: 0, names: [], partIds: [], assemblies: [], thickness: sp.thickness, width: sp.cutWidth, length: sp.cutLength, notes };
      rowsByKey.set(rowKey, row);
      section.rows.push(row);
    }
    row.qty++;
    row.partIds.push(sp.part.id);
    if (!row.names.includes(sp.part.name)) row.names.push(sp.part.name);
    const outer = ancestors(solved.project, sp.part.id).at(-1);
    const asmName = outer && solved.project.assemblies?.find((a) => a.id === outer)?.name;
    if (asmName && !row.assemblies.includes(asmName)) row.assemblies.push(asmName);
  }

  const partsById = new Map<string, SolvedPart>(solved.parts.map((p) => [p.part.id, p]));
  for (const section of sections.values()) {
    section.rows.sort((a, b) => b.length - a.length || b.width - a.width);
    const pieces = section.rows.flatMap((r) => r.partIds.map((id) => partsById.get(id)!));
    if (section.stock.category === 'sheet') {
      const sheet = section.stock.sheetSizes?.[0] ?? { width: 48, length: 96 };
      const area = pieces.reduce((sum, p) => sum + p.cutWidth * p.cutLength, 0);
      section.sheet = { area, sheetWidth: sheet.width, sheetLength: sheet.length, sheetsByArea: area / (sheet.width * sheet.length) };
    } else {
      section.totalLength = pieces.reduce((sum, p) => sum + p.cutLength, 0);
    }
  }

  const lib = solved.library;
  const ordered = [...sections.values()].sort(
    (a, b) =>
      STOCK_CATEGORIES.indexOf(a.stock.category) - STOCK_CATEGORIES.indexOf(b.stock.category) ||
      lib.indexOf(a.stock.id) - lib.indexOf(b.stock.id) ||
      (a.species ?? '').localeCompare(b.species ?? ''),
  );
  return { name: solved.project.name, sections: ordered, hardware: hardwareList(solved) };
}

function hardwareList(solved: SolvedProject): HardwareItem[] {
  const totals = new Map<string, number>();
  const visible = visiblePlacements(solved.project, solved.library);
  for (const j of solved.project.joints) {
    if (j.type !== 'hinge' || !solved.joints.has(j.id)) continue;
    const setup = hingeSetup(solved.project, j, visible);
    if (!setup) continue;
    const h = hingeHardware(setup.joint, setup.edge);
    totals.set(h.item, (totals.get(h.item) ?? 0) + h.qty);
  }
  return [...totals].map(([item, qty]) => ({ qty, item }));
}

// ---- Plain-text output --------------------------------------------------

const CATEGORY_NAMES: Record<StockItem['category'], string> = {
  construction: 'construction',
  s4s: 'S4S board',
  sheet: 'sheet goods',
};

function feetLabel(inches: number): string {
  return `${(inches / 12).toFixed(1)} ft`;
}

/** Fixed-width text cut list, suitable for a terminal or a quick printout. */
export function formatCutListText(cutList: CutList, issues: SolvedProject['issues'] = []): string {
  const lines: string[] = [];
  lines.push(`CUT LIST — ${cutList.name}`);
  lines.push('Sizes are T × W × L (cut), to the nearest 1/32".');

  for (const section of cutList.sections) {
    const species = section.species ? ` · ${section.species}` : '';
    lines.push('');
    lines.push(`${section.stock.name}${species} (${CATEGORY_NAMES[section.stock.category]})`);

    const table = section.rows.map((r) => ({
      qty: String(r.qty),
      part: r.names.join(', '),
      size: `${formatInches(r.thickness)} × ${formatInches(r.width)} × ${formatInches(r.length)}`,
      notes: r.notes,
    }));
    const wQty = Math.max(3, ...table.map((t) => t.qty.length));
    const wPart = Math.max(4, ...table.map((t) => t.part.length));
    const wSize = Math.max(4, ...table.map((t) => t.size.length));
    lines.push(`  ${'Qty'.padStart(wQty)}  ${'Part'.padEnd(wPart)}  ${'Size'.padEnd(wSize)}  Notes`);
    for (const t of table) {
      const [first, ...rest] = t.notes.length ? t.notes : [''];
      lines.push(`  ${t.qty.padStart(wQty)}  ${t.part.padEnd(wPart)}  ${t.size.padEnd(wSize)}  ${first}`.trimEnd());
      for (const note of rest) lines.push(`  ${''.padStart(wQty)}  ${''.padEnd(wPart)}  ${''.padEnd(wSize)}  ${note}`);
    }

    if (section.totalLength !== undefined) {
      lines.push(`  Total: ${feetLabel(section.totalLength)} of ${section.stock.name}`);
    }
    if (section.sheet) {
      const s = section.sheet;
      const sqft = (s.area / 144).toFixed(1);
      lines.push(
        `  Total: ${sqft} sq ft ≈ ${s.sheetsByArea.toFixed(2)} of a ${s.sheetWidth / 12}×${s.sheetLength / 12} sheet (by area only; allow for saw kerf and layout)`,
      );
    }
  }

  if (cutList.hardware.length) {
    lines.push('', 'Hardware');
    for (const h of cutList.hardware) lines.push(`  ${String(h.qty).padStart(3)}  ${h.item}`);
  }

  const errors = issues.filter((i) => i.level === 'error');
  const warnings = issues.filter((i) => i.level === 'warning');
  if (errors.length) {
    lines.push('', 'ERRORS (these parts or joints are left out):');
    for (const e of errors) lines.push(`  ! ${e.message}`);
  }
  if (warnings.length) {
    lines.push('', 'Warnings:');
    for (const w of warnings) lines.push(`  - ${w.message}`);
  }
  return lines.join('\n') + '\n';
}
