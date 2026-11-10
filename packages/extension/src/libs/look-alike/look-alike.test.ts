import { describe, it, expect } from 'vitest';
import { isLookAlike, lookAlikes } from '.';

const REAL_SOL = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU';
const REAL_EVM = '0xAbCd1234567890aBcDeF1234567890abCDef5678';
// Same ends, different middle, same length: what a poisoner generates.
const fake = (real: string, keep: number, fill: string) =>
  real.slice(0, keep) + fill.repeat(real.length - keep - 4) + real.slice(-4);
const FAKE_SOL = fake(REAL_SOL, 4, 'z');
const FAKE_EVM = fake(REAL_EVM, 6, '9').toLowerCase();

describe('look-alike addresses', () => {
  it('matches the same start and end on a different address', () => {
    expect(isLookAlike(REAL_SOL, FAKE_SOL)).toBe(true);
    expect(isLookAlike(REAL_SOL, fake(REAL_SOL, 3, 'z'))).toBe(false);
    expect(isLookAlike(REAL_SOL, REAL_SOL)).toBe(false);
  });

  it('ignores case and the 0x prefix on EVM addresses', () => {
    expect(isLookAlike(REAL_EVM, FAKE_EVM)).toBe(true);
    expect(isLookAlike(REAL_EVM, REAL_EVM.toLowerCase())).toBe(false);
  });

  it("doesn't count the bc1q prefix every address shares", () => {
    const a = 'bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh';
    expect(isLookAlike(a, fake(a, 4, 'z'))).toBe(false);
    expect(isLookAlike(a, fake(a, 8, 'z'))).toBe(true);
  });

  it('flags only the candidates that imitate a known address', () => {
    const other = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM';
    const out = lookAlikes([FAKE_EVM, REAL_EVM, other, ''], [REAL_EVM]);
    expect([...out]).toEqual([FAKE_EVM]);
  });
});
