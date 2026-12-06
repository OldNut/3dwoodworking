// Measurements are stored as decimal inches and shown as fractions.

/** Display precision: fractions are shown to the nearest 1/32". */
export const DISPLAY_DENOMINATOR = 32;

const EPS = 1e-9;

/** Round to the nearest multiple of `step`. */
export function roundTo(value: number, step: number): number {
  return Math.round(value / step + EPS) * step;
}

/** Round up to the next multiple of `step` (an exact multiple stays put). */
export function roundUpTo(value: number, step: number): number {
  return Math.ceil(value / step - EPS) * step;
}

/** Round down to the previous multiple of `step` (an exact multiple stays put). */
export function roundDownTo(value: number, step: number): number {
  return Math.floor(value / step + EPS) * step;
}

export class LengthParseError extends Error {
  constructor(input: string) {
    super(`Can't read "${input}" as a length. Try 2-1/2, 2 1/2, 2.5, 30", or 2'6".`);
    this.name = 'LengthParseError';
  }
}

/**
 * Parse a length into decimal inches.
 * Accepts: 2.5, 2-1/2, 2 1/2, 3/4, 30", 30in, 2', 2'6", 2' 6-1/2".
 * Numbers pass through unchanged.
 */
export function parseLength(input: string | number): number {
  if (typeof input === 'number') {
    if (!Number.isFinite(input)) throw new LengthParseError(String(input));
    return input;
  }
  const text = input.trim();
  if (text === '') throw new LengthParseError(input);

  let feet = 0;
  let rest = text;
  const feetMatch = /^(\d+(?:\.\d+)?)\s*(?:'|ft)\s*(.*)$/.exec(text);
  if (feetMatch) {
    feet = Number(feetMatch[1]);
    rest = feetMatch[2] ?? '';
  }

  rest = rest.replace(/\s*(?:"|in)$/, '').trim();
  if (rest === '') {
    if (feetMatch) return feet * 12;
    throw new LengthParseError(input);
  }

  const inches = parseInches(rest);
  if (inches === undefined) throw new LengthParseError(input);
  return feet * 12 + inches;
}

function parseInches(text: string): number | undefined {
  let m = /^(\d+(?:\.\d+)?|\.\d+)$/.exec(text);
  if (m) return Number(m[1]);

  m = /^(\d+)\s*(?:-|\s)\s*(\d+)\s*\/\s*(\d+)$/.exec(text);
  if (m) {
    const den = Number(m[3]);
    if (den === 0) return undefined;
    return Number(m[1]) + Number(m[2]) / den;
  }

  m = /^(\d+)\s*\/\s*(\d+)$/.exec(text);
  if (m) {
    const den = Number(m[2]);
    if (den === 0) return undefined;
    return Number(m[1]) / den;
  }
  return undefined;
}

function gcd(a: number, b: number): number {
  while (b) [a, b] = [b, a % b];
  return a;
}

export interface FormatOptions {
  /** Denominator to round to. Default 32. */
  denominator?: number;
  /** Append the inch mark ("). Default true. */
  inchMark?: boolean;
}

/** Format decimal inches as a fraction, e.g. 2.5 → `2-1/2"`, 0.71875 → `23/32"`. */
export function formatInches(value: number, options: FormatOptions = {}): string {
  const den = options.denominator ?? DISPLAY_DENOMINATOR;
  const mark = options.inchMark === false ? '' : '"';
  const sign = value < 0 ? '-' : '';
  const units = Math.round(Math.abs(value) * den);
  const whole = Math.floor(units / den);
  let num = units % den;
  let d = den;
  if (num !== 0) {
    const g = gcd(num, d);
    num /= g;
    d /= g;
  }
  let body: string;
  if (num === 0) body = String(whole);
  else if (whole === 0) body = `${num}/${d}`;
  else body = `${whole}-${num}/${d}`;
  if (body === '0') return `0${mark}`;
  return `${sign}${body}${mark}`;
}
