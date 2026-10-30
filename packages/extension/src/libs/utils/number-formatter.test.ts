import { describe, it, expect } from 'vitest';
import { formatFloatingPointValue } from './number-formatter';

// Fork (WP3): crypto amounts are shown exactly, trailing zeros trimmed.
describe('formatFloatingPointValue', () => {
  it.each([
    ['0.15320000', '0.1532'], // BTC, trailing zeros dropped
    ['0.15324567', '0.15324567'], // BTC, all 8 decimals
    ['10.717232', '10.717232'], // USDC, all 6 decimals
    ['0.0000001234', '0.0000001234'], // DOT, 10 decimals, no "< 0.000001"
    ['0.000000000000000001', '0.000000000000000001'], // 1 wei
    ['12345.67891234', '12,345.67891234'], // no rounding to 2 dp
    ['1234567.5', '1,234,567.5'], // no "1.23M" abbreviation
    ['0', '0'],
    ['', '0'],
  ])('%s -> %s', (input, expected) => {
    expect(formatFloatingPointValue(input).value).toBe(expected);
  });

  it('trims float noise from JS numbers beyond 18 decimals', () => {
    expect(formatFloatingPointValue('0.1234567890123456789999').value).toBe(
      '0.123456789012345678',
    );
  });
});
