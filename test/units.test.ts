import { describe, expect, it } from 'vitest';
import { formatInches, LengthParseError, parseLength, roundTo, roundUpTo } from '../src/core/units.js';

describe('parseLength', () => {
  it.each([
    ['2.5', 2.5],
    ['2-1/2', 2.5],
    ['2 1/2', 2.5],
    ['3/4', 0.75],
    ['30"', 30],
    ['30in', 30],
    ['.5', 0.5],
    ["2'", 24],
    ["2'6\"", 30],
    ["2' 6-1/2\"", 30.5],
    ['  23-1/4 ', 23.25],
  ])('%s → %d', (input, expected) => {
    expect(parseLength(input)).toBeCloseTo(expected, 9);
  });

  it('passes numbers through', () => {
    expect(parseLength(1.5)).toBe(1.5);
  });

  it.each(['', 'abc', '2-1/0', '1/2/3', '-2'])('rejects %j', (input) => {
    expect(() => parseLength(input)).toThrow(LengthParseError);
  });
});

describe('formatInches', () => {
  it.each([
    [2.5, '2-1/2"'],
    [0.75, '3/4"'],
    [23 / 32, '23/32"'],
    [30, '30"'],
    [0, '0"'],
    [1.0625, '1-1/16"'],
    [-0.34375, '-11/32"'],
    [2.999, '3"'], // rounds to nearest 1/32
  ])('%d → %s', (value, expected) => {
    expect(formatInches(value)).toBe(expected);
  });

  it('can drop the inch mark and use 1/16 precision', () => {
    expect(formatInches(23 / 32, { denominator: 16, inchMark: false })).toBe('3/4');
  });
});

describe('rounding', () => {
  it('handles floating point noise', () => {
    expect(roundTo(0.1 + 0.2, 0.1)).toBeCloseTo(0.3);
    expect(roundUpTo(0.25, 1 / 16)).toBe(0.25);
    expect(roundUpTo(7 / 32, 1 / 16)).toBe(0.25);
  });
});
