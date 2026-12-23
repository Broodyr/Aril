import { describe, expect, it } from 'vitest';
import { parseAmount } from '../amount';

const read = (text: string, decimals = 8) =>
  parseAmount(text, { decimals, symbol: 'BTC' });

describe('parseAmount', () => {
  it.each([
    ['1', 100_000_000n],
    ['0', 0n],
    ['1.', 100_000_000n],
    ['.5', 50_000_000n],
    ['0.00000001', 1n],
    [' 0.5\n', 50_000_000n],
    ['\u00a00.5\u202f', 50_000_000n],
    ['0,5', 50_000_000n],
    [',5', 50_000_000n],
    ['1,5', 150_000_000n],
    ['12,34', 1_234_000_000n],
    // nobody groups thousands like these
    ['0,123', 12_300_000n],
    ['1234,567', 123_456_700_000n],
    ['00,125', 12_500_000n],
    ['007', 700_000_000n],
    ['21000000.12345678', 2_100_000_012_345_678n],
  ])('reads "%s"', (text, base) => {
    expect(read(text)).toEqual({ base });
  });

  it('keeps every digit of 18 decimals', () => {
    expect(read('123456789.123456789012345678', 18)).toEqual({
      base: 123456789123456789012345678n,
    });
  });

  it.each(['1,234', '12,345', '999,000'])('does not guess at "%s"', text => {
    expect(read(text).error).toContain('two ways');
  });

  it.each([
    '1e3',
    '1E-3',
    '0x10',
    '-1',
    '+1',
    '1 000',
    '1.2.3',
    '1,2,3',
    '1,234,567',
    '1.234,5',
    '1,234.5',
    '.',
    ',',
    'abc',
    'NaN',
    'Infinity',
    '1.5 BTC',
    '٣',
    '1_000',
    "1'000",
  ])('refuses "%s"', text => {
    const { base, error } = read(text);
    expect(base).toBeUndefined();
    expect(error).toContain('plain number');
  });

  it('refuses more decimals than there are, zeros included', () => {
    expect(read('0.000000001').error).toContain('Too many decimals');
    expect(read('0,000000001').error).toContain('Too many decimals');
    expect(read('1.000000000').error).toContain('BTC has 8');
    expect(read('1.5', 0).error).toContain('BTC has none');
    expect(read('5.', 0)).toEqual({ base: 5n });
  });

  it('has nothing to say while the field is empty', () => {
    expect(read('')).toEqual({ error: '' });
    expect(read('  ')).toEqual({ error: '' });
  });
});
