// Loading a project from JSON: checks the structure and turns length strings ("2-1/2") into numbers.

import {
  JOINT_TYPES,
  PROJECT_FORMAT,
  PROJECT_VERSION,
  SIDES,
  END_SIDES,
  HINGE_KINDS,
  HINGE_MOUNTINGS,
  type Assembly,
  type Joint,
  type Part,
  type Project,
  type QuarterTurns,
  type Vec3,
} from './model.js';
import { STOCK_CATEGORIES, type StockItem } from './stock.js';
import { parseLength } from './units.js';

export class ProjectLoadError extends Error {
  constructor(public readonly problems: string[]) {
    super(`The project file has problems:\n  - ${problems.join('\n  - ')}`);
    this.name = 'ProjectLoadError';
  }
}

type Obj = Record<string, unknown>;

function isObj(v: unknown): v is Obj {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Collects problems with paths so one load reports everything at once. */
class Reader {
  problems: string[] = [];

  fail(path: string, msg: string): undefined {
    this.problems.push(`${path}: ${msg}`);
    return undefined;
  }

  str(o: Obj, key: string, path: string, required = true): string | undefined {
    const v = o[key];
    if (v === undefined && !required) return undefined;
    if (typeof v !== 'string' || v === '') return this.fail(`${path}.${key}`, 'must be a non-empty string');
    return v;
  }

  len(o: Obj, key: string, path: string, required = false): number | undefined {
    const v = o[key];
    if (v === undefined) return required ? this.fail(`${path}.${key}`, 'is required') : undefined;
    if (typeof v !== 'number' && typeof v !== 'string') return this.fail(`${path}.${key}`, 'must be a length');
    try {
      return parseLength(v);
    } catch (e) {
      return this.fail(`${path}.${key}`, (e as Error).message);
    }
  }

  num(o: Obj, key: string, path: string): number | undefined {
    const v = o[key];
    if (v === undefined) return undefined;
    if (typeof v !== 'number' || !Number.isFinite(v)) return this.fail(`${path}.${key}`, 'must be a number');
    return v;
  }

  bool(o: Obj, key: string, path: string): boolean | undefined {
    const v = o[key];
    if (v === undefined) return undefined;
    if (typeof v !== 'boolean') return this.fail(`${path}.${key}`, 'must be true or false');
    return v;
  }

  oneOf<T extends string>(o: Obj, key: string, path: string, options: readonly T[], required = true): T | undefined {
    const v = o[key];
    if (v === undefined && !required) return undefined;
    if (typeof v !== 'string' || !options.includes(v as T)) {
      return this.fail(`${path}.${key}`, `must be one of ${options.map((x) => `"${x}"`).join(', ')}`);
    }
    return v as T;
  }
}

/** Copy only the defined values (keeps saved files and test expectations tidy). */
function defined<T extends Obj>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
}

/** Parse and check a project. Throws ProjectLoadError listing every problem found. */
export function loadProject(data: unknown): Project {
  const r = new Reader();
  if (!isObj(data)) throw new ProjectLoadError(['the file is not a JSON object']);

  if (data.format !== PROJECT_FORMAT) {
    r.fail('format', `must be "${PROJECT_FORMAT}" (is this a woodcad project file?)`);
  }
  if (data.version !== PROJECT_VERSION) {
    r.fail('version', `this app reads version ${PROJECT_VERSION} files`);
  }
  const name = r.str(data, 'name', 'project') ?? '';

  const settings = isObj(data.settings) ? data.settings : {};
  const defaultSpecies: Record<string, string> = {};
  if (isObj(settings.defaultSpecies)) {
    for (const [k, v] of Object.entries(settings.defaultSpecies)) {
      if (!STOCK_CATEGORIES.includes(k as never)) r.fail(`settings.defaultSpecies.${k}`, 'is not a stock category');
      else if (typeof v !== 'string') r.fail(`settings.defaultSpecies.${k}`, 'must be a string');
      else defaultSpecies[k] = v;
    }
  }

  const stock = readList(r, data, 'stock', (o, p) => readStock(r, o, p));
  const parts = readList(r, data, 'parts', (o, p) => readPart(r, o, p));
  const joints = readList(r, data, 'joints', (o, p) => readJoint(r, o, p));

  const assemblies = readList(r, data, 'assemblies', (o, p) => readAssembly(r, o, p));

  checkUniqueIds(r, 'parts', parts);
  checkUniqueIds(r, 'joints', joints);
  checkUniqueIds(r, 'assemblies', assemblies);
  const partIds = new Set(parts.map((x) => x.id));
  for (const a of assemblies) if (partIds.has(a.id)) r.fail('assemblies', `id "${a.id}" is also a part's id`);
  checkAssemblies(r, parts, assemblies);

  if (r.problems.length) throw new ProjectLoadError(r.problems);
  return {
    format: PROJECT_FORMAT,
    version: PROJECT_VERSION,
    name,
    settings: Object.keys(defaultSpecies).length ? { defaultSpecies } : {},
    stock,
    parts,
    joints,
    ...(assemblies.length ? { assemblies } : {}),
  };
}

function readAssembly(r: Reader, o: Obj, p: string): Assembly | undefined {
  const id = r.str(o, 'id', p);
  const name = r.str(o, 'name', p, false) ?? id;
  const members = o.members;
  if (!Array.isArray(members) || !members.every((m) => typeof m === 'string')) {
    return r.fail(`${p}.members`, 'must be a list of part or assembly ids');
  }
  if (!id || !name) return undefined;
  const hidden = r.bool(o, 'hidden', p) || undefined;
  return defined({ id, name, members: [...members] as string[], hidden });
}

/** Members must exist, belong to one assembly only, and no assembly may contain itself. */
function checkAssemblies(r: Reader, parts: Part[], assemblies: Assembly[]): void {
  const known = new Set([...parts.map((x) => x.id), ...assemblies.map((a) => a.id)]);
  const owner = new Map<string, string>();
  for (const a of assemblies) {
    for (const m of a.members) {
      if (!known.has(m)) r.fail(`assemblies "${a.id}"`, `member "${m}" is not a part or assembly`);
      else if (owner.has(m)) r.fail(`assemblies "${a.id}"`, `"${m}" is already in assembly "${owner.get(m)}"`);
      else owner.set(m, a.id);
    }
  }
  for (const a of assemblies) {
    const seen = new Set<string>();
    for (let at: string | undefined = a.id; at; at = owner.get(at)) {
      if (seen.has(at)) {
        r.fail(`assemblies "${a.id}"`, 'is inside itself');
        break;
      }
      seen.add(at);
    }
  }
}

function readList<T>(r: Reader, data: Obj, key: string, read: (o: Obj, path: string) => T | undefined): T[] {
  const v = data[key];
  if (v === undefined) return [];
  if (!Array.isArray(v)) {
    r.fail(key, 'must be a list');
    return [];
  }
  const out: T[] = [];
  v.forEach((item, i) => {
    const path = `${key}[${i}]`;
    if (!isObj(item)) {
      r.fail(path, 'must be an object');
      return;
    }
    const value = read(item, path);
    if (value !== undefined) out.push(value);
  });
  return out;
}

function checkUniqueIds(r: Reader, key: string, items: Array<{ id: string }>): void {
  const seen = new Set<string>();
  for (const { id } of items) {
    if (seen.has(id)) r.fail(key, `id "${id}" is used more than once`);
    seen.add(id);
  }
}

function readStock(r: Reader, o: Obj, p: string): StockItem | undefined {
  const id = r.str(o, 'id', p);
  const name = r.str(o, 'name', p);
  const category = r.oneOf(o, 'category', p, STOCK_CATEGORIES);
  const thickness = r.len(o, 'thickness', p, true);
  const width = r.len(o, 'width', p);
  if (!id || !name || !category || thickness === undefined) return undefined;
  const nominal = r.str(o, 'nominal', p, false) ?? name;
  let lengths: number[] | undefined;
  if (Array.isArray(o.lengths)) {
    lengths = o.lengths.map((l, i) => {
      try {
        return parseLength(l as string | number);
      } catch (e) {
        r.fail(`${p}.lengths[${i}]`, (e as Error).message);
        return 0;
      }
    });
  }
  let sheetSizes: StockItem['sheetSizes'];
  if (Array.isArray(o.sheetSizes)) {
    sheetSizes = o.sheetSizes.flatMap((s, i) => {
      if (!isObj(s)) return r.fail(`${p}.sheetSizes[${i}]`, 'must be { width, length }') ?? [];
      const w = r.len(s, 'width', `${p}.sheetSizes[${i}]`, true);
      const l = r.len(s, 'length', `${p}.sheetSizes[${i}]`, true);
      return w !== undefined && l !== undefined ? [{ width: w, length: l }] : [];
    });
  }
  if (category !== 'sheet' && width === undefined) r.fail(`${p}.width`, 'is required for boards');
  const material = r.str(o, 'material', p, false);
  return defined({ id, name, category, nominal, thickness, width, lengths, sheetSizes, material });
}

function readPart(r: Reader, o: Obj, p: string): Part | undefined {
  const id = r.str(o, 'id', p);
  const stock = r.str(o, 'stock', p);
  const length = r.len(o, 'length', p, true);
  const width = r.len(o, 'width', p);
  const name = r.str(o, 'name', p, false) ?? id;
  const species = r.str(o, 'species', p, false);
  const position = readVec(r, o, 'position', p);
  const rotation = readTurns(r, o, 'rotation', p);
  const hidden = r.bool(o, 'hidden', p) || undefined;
  if (!id || !stock || length === undefined || !name) return undefined;
  return defined({ id, name, stock, length, width, species, position, rotation, hidden });
}

function readVec(r: Reader, o: Obj, key: string, p: string): Vec3 | undefined {
  const v = o[key];
  if (v === undefined) return undefined;
  if (!Array.isArray(v) || v.length !== 3) return r.fail(`${p}.${key}`, 'must be [x, y, z]');
  const out = v.map((x, i) => {
    if (typeof x !== 'number' && typeof x !== 'string') return r.fail(`${p}.${key}[${i}]`, 'must be a length');
    try {
      return parseLength(x);
    } catch (e) {
      return r.fail(`${p}.${key}[${i}]`, (e as Error).message);
    }
  });
  return out.every((x) => x !== undefined) ? (out as Vec3) : undefined;
}

function readTurns(r: Reader, o: Obj, key: string, p: string): QuarterTurns | undefined {
  const v = o[key];
  if (v === undefined) return undefined;
  if (!Array.isArray(v) || v.length !== 3 || !v.every((x) => Number.isInteger(x))) {
    return r.fail(`${p}.${key}`, 'must be three whole numbers of quarter turns, e.g. [0, 1, 0]');
  }
  return v.map((x: number) => ((x % 4) + 4) % 4) as QuarterTurns;
}

function readJoint(r: Reader, o: Obj, p: string): Joint | undefined {
  const id = r.str(o, 'id', p);
  const type = r.oneOf(o, 'type', p, JOINT_TYPES);
  if (!id || !type) return undefined;
  const before = r.problems.length;

  const tBase = () =>
    defined({
      id,
      part: r.str(o, 'part', p),
      end: r.oneOf(o, 'end', p, END_SIDES),
      host: r.str(o, 'host', p),
      into: r.oneOf(o, 'into', p, ['face', 'edge'] as const, false),
      at: r.len(o, 'at', p),
    });
  const cornerEnd = (key: 'a' | 'b') => {
    const v = o[key];
    if (!isObj(v)) return r.fail(`${p}.${key}`, 'must be { part, end }');
    const part = r.str(v, 'part', `${p}.${key}`);
    const end = r.oneOf(v, 'end', `${p}.${key}`, END_SIDES);
    return part && end ? { part, end } : undefined;
  };
  const cBase = () => ({ id, a: cornerEnd('a'), b: cornerEnd('b') });

  let joint: Obj;
  switch (type) {
    case 'butt':
      joint = { ...tBase(), type, fastener: r.str(o, 'fastener', p, false) };
      break;
    case 'mortise-tenon':
      joint = {
        ...tBase(),
        type,
        through: r.bool(o, 'through', p),
        tenonThickness: r.len(o, 'tenonThickness', p),
        tenonLength: r.len(o, 'tenonLength', p),
        shoulder: r.len(o, 'shoulder', p),
        proud: r.len(o, 'proud', p),
      };
      break;
    case 'dado':
    case 'half-lap-t':
      joint = { ...tBase(), type, depth: r.len(o, 'depth', p) };
      break;
    case 'butt-corner':
      joint = {
        ...cBase(),
        type,
        overlap: r.oneOf(o, 'overlap', p, ['a', 'b'] as const),
        into: r.oneOf(o, 'into', p, ['face', 'edge'] as const, false),
        fastener: r.str(o, 'fastener', p, false),
      };
      break;
    case 'rabbet':
      joint = {
        ...cBase(),
        type,
        rabbeted: r.oneOf(o, 'rabbeted', p, ['a', 'b'] as const),
        depth: r.len(o, 'depth', p),
      };
      break;
    case 'miter':
      joint = { ...cBase(), type, angle: r.num(o, 'angle', p) };
      break;
    case 'half-lap-corner':
      joint = { ...cBase(), type, depth: r.len(o, 'depth', p) };
      break;
    case 'half-lap-cross': {
      const side = (key: 'a' | 'b') => {
        const v = o[key];
        if (!isObj(v)) return r.fail(`${p}.${key}`, 'must be { part, at? }');
        const part = r.str(v, 'part', `${p}.${key}`);
        return part ? defined({ part, at: r.len(v, 'at', `${p}.${key}`) }) : undefined;
      };
      joint = { id, type, a: side('a'), b: side('b'), depth: r.len(o, 'depth', p) };
      break;
    }
    case 'groove':
      joint = {
        id,
        type,
        panel: r.str(o, 'panel', p),
        side: r.oneOf(o, 'side', p, SIDES),
        host: r.str(o, 'host', p),
        depth: r.len(o, 'depth', p),
        width: r.len(o, 'width', p),
        clearance: r.len(o, 'clearance', p),
        offset: r.len(o, 'offset', p),
      };
      break;
    case 'other': {
      const end = (key: 'a' | 'b') => {
        const v = o[key];
        if (!isObj(v)) return r.fail(`${p}.${key}`, 'must be { part }');
        const part = r.str(v, 'part', `${p}.${key}`);
        return part ? { part } : undefined;
      };
      joint = { id, type, a: end('a'), b: end('b'), fastener: r.str(o, 'fastener', p, false) };
      break;
    }
    case 'hinge': {
      const count = r.num(o, 'count', p);
      if (count !== undefined && (!Number.isInteger(count) || count < 1)) r.fail(`${p}.count`, 'must be a whole number, 1 or more');
      joint = {
        id,
        type,
        door: r.str(o, 'door', p),
        side: r.oneOf(o, 'side', p, SIDES),
        case: r.str(o, 'case', p),
        kind: r.oneOf(o, 'kind', p, HINGE_KINDS, false),
        mounting: r.oneOf(o, 'mounting', p, HINGE_MOUNTINGS),
        count,
        fromEnds: r.len(o, 'fromEnds', p),
        size: r.len(o, 'size', p),
        reveal: r.len(o, 'reveal', p),
        overlay: r.len(o, 'overlay', p),
        maxAngle: r.num(o, 'maxAngle', p),
        flip: r.bool(o, 'flip', p),
      };
      break;
    }
  }
  if (r.problems.length > before) return undefined;
  return defined(joint) as unknown as Joint;
}

/** Project → pretty JSON text, with short lists like [x, y, z] kept on one line. */
export function serializeProject(project: Project): string {
  const text = JSON.stringify(project, null, 2);
  return text.replace(/\[\s*([^[\]{}]*?)\s*\]/g, (_, inner: string) => `[${inner.split(/,\s*/).join(', ')}]`) + '\n';
}

/** Read project JSON text. Throws ProjectLoadError (or SyntaxError for broken JSON). */
export function parseProject(text: string): Project {
  return loadProject(JSON.parse(text));
}
