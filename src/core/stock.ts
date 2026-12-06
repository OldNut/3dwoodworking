// The lumber library: kinds of material you can buy, with actual (not nominal) sizes.

export type StockCategory = 'construction' | 's4s' | 'sheet';

export const STOCK_CATEGORIES: readonly StockCategory[] = ['construction', 's4s', 'sheet'];

export interface SheetSize {
  /** Short side, inches. */
  width: number;
  /** Long side, inches. */
  length: number;
}

export interface StockItem {
  id: string;
  /** Display name, e.g. "1x3". */
  name: string;
  category: StockCategory;
  /** Nominal size as sold, e.g. "1x3" or "3/4 plywood". */
  nominal: string;
  /** Actual thickness, inches. */
  thickness: number;
  /** Actual width, inches. Boards only; sheet parts set their own width. */
  width?: number;
  /** Lengths sold, inches (boards). */
  lengths?: number[];
  /** Sheet sizes sold (sheet goods). */
  sheetSizes?: SheetSize[];
  /** For sheet goods: "Plywood", "MDF". */
  material?: string;
}

const FT = 12;

/** Standard actual width for a nominal board width (2 → 1-1/2", 8 → 7-1/4", ...). */
const ACTUAL_WIDTH: Record<number, number> = {
  2: 1.5,
  3: 2.5,
  4: 3.5,
  6: 5.5,
  8: 7.25,
  10: 9.25,
  12: 11.25,
};

function actualWidth(nominal: number): number {
  const w = ACTUAL_WIDTH[nominal];
  if (w === undefined) throw new Error(`No standard actual width for nominal ${nominal}`);
  return w;
}

function construction(): StockItem[] {
  const lengths = [8, 10, 12, 16].map((f) => f * FT);
  const items: StockItem[] = [2, 3, 4, 6, 8, 10, 12].map((w) => ({
    id: `construction-2x${w}`,
    name: `2x${w}`,
    category: 'construction',
    nominal: `2x${w}`,
    thickness: 1.5,
    width: actualWidth(w),
    lengths,
  }));
  items.push({
    id: 'construction-4x4',
    name: '4x4',
    category: 'construction',
    nominal: '4x4',
    thickness: 3.5,
    width: 3.5,
    lengths,
  });
  return items;
}

function s4s(): StockItem[] {
  const lengths = [2, 3, 4, 6, 8].map((f) => f * FT);
  const boards: StockItem[] = [2, 3, 4, 6, 8, 10, 12].map((w) => ({
    id: `s4s-1x${w}`,
    name: `1x${w}`,
    category: 's4s',
    nominal: `1x${w}`,
    thickness: 0.75,
    width: actualWidth(w),
    lengths,
  }));
  // Thin hobby boards: sold as 1/2x4, 1/4x4, etc. Thickness is actual; width follows the nominal rule.
  const thinLengths = [2, 3, 4].map((f) => f * FT);
  for (const [label, t] of [
    ['1/2', 0.5],
    ['1/4', 0.25],
  ] as const) {
    for (const w of [2, 3, 4, 6]) {
      boards.push({
        id: `s4s-${label.replace('/', '-')}x${w}`,
        name: `${label}x${w}`,
        category: 's4s',
        nominal: `${label}x${w}`,
        thickness: t,
        width: actualWidth(w),
        lengths: thinLengths,
      });
    }
  }
  return boards;
}

function sheet(): StockItem[] {
  const sheetSizes: SheetSize[] = [
    { width: 48, length: 96 },
    { width: 24, length: 48 },
    { width: 48, length: 48 },
  ];
  const specs: Array<[string, string, string, number]> = [
    ['ply-3-4', 'Plywood', '3/4', 23 / 32],
    ['ply-1-2', 'Plywood', '1/2', 15 / 32],
    ['ply-1-4', 'Plywood', '1/4', 7 / 32],
    ['mdf-3-4', 'MDF', '3/4', 0.75],
    ['mdf-1-2', 'MDF', '1/2', 0.5],
    ['mdf-1-4', 'MDF', '1/4', 0.25],
  ];
  return specs.map(([id, material, nominal, thickness]) => ({
    id: `sheet-${id}`,
    name: `${nominal} ${material.toLowerCase() === 'mdf' ? 'MDF' : 'plywood'}`,
    category: 'sheet',
    nominal: `${nominal} ${material}`,
    thickness,
    sheetSizes,
    material,
  }));
}

/** The built-in library, in display order. */
export const DEFAULT_STOCK: readonly StockItem[] = [...construction(), ...s4s(), ...sheet()];

/** A stock library: built-ins with project overrides applied (matched by id; new ids are added). */
export class StockLibrary {
  private readonly byId = new Map<string, StockItem>();
  private readonly order: string[] = [];

  constructor(overrides: readonly StockItem[] = [], base: readonly StockItem[] = DEFAULT_STOCK) {
    for (const item of [...base, ...overrides]) {
      if (!this.byId.has(item.id)) this.order.push(item.id);
      this.byId.set(item.id, item);
    }
  }

  get(id: string): StockItem | undefined {
    return this.byId.get(id);
  }

  all(): StockItem[] {
    return this.order.map((id) => this.byId.get(id)!);
  }

  /** Position in display order (for sorting cut lists). */
  indexOf(id: string): number {
    return this.order.indexOf(id);
  }
}

/** Longest board length sold for this stock, if it's a board. */
export function maxBoardLength(stock: StockItem): number | undefined {
  if (!stock.lengths || stock.lengths.length === 0) return undefined;
  return Math.max(...stock.lengths);
}

/** Does a W×L panel fit on any sheet size of this stock (either orientation)? */
export function fitsOnSheet(stock: StockItem, width: number, length: number): boolean {
  return (stock.sheetSizes ?? []).some(
    (s) =>
      (width <= s.width + 1e-9 && length <= s.length + 1e-9) ||
      (width <= s.length + 1e-9 && length <= s.width + 1e-9),
  );
}
