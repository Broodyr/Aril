import { describe, expect, it } from 'vitest';
import { checkFee } from '../libs/fee-check';

const btc = { decimals: 8, currencyName: 'BTC' };
const check = (options: Partial<Parameters<typeof checkFee>[0]>) =>
  checkFee(
    { rate: 5, fastest: 12, fee: 705, amount: 200_000, ...options },
    btc,
  );

describe('a fee rate typed by hand', () => {
  it('is fine near the going rates, for a small part of the amount', () => {
    expect(check({})).toBe('');
    expect(check({ rate: 36, fee: 5076 })).toBe('');
    expect(check({ fee: 6000 })).toBe('');
    expect(check({ fee: undefined })).toBe('');
  });

  it('500 for 5.00 has to be confirmed, with the fee and its share', () => {
    expect(check({ rate: 500, fee: 70_500 })).toBe(
      'At 500 sat/vB the fee is 0.000705 BTC, 35% of the amount. That is 42 times the fastest rate right now (12 sat/vB).',
    );
  });

  it('also when it is a trifle of a large amount', () => {
    const text = check({ rate: 500, fee: 70_500, amount: 200_000_000 });
    expect(text).toContain('0.000705 BTC, 0.035% of the amount');
    expect(text).toContain('42 times');
  });

  it('also before there is a transaction', () => {
    expect(check({ rate: 36.1, fee: undefined })).toContain(
      'You entered 36.1 sat/vB.',
    );
  });

  it('more than 3% of the amount has to be confirmed at any rate', () => {
    expect(check({ fee: 6001 })).toBe(
      'At 5 sat/vB the fee is 0.00006001 BTC, 3% of the amount.',
    );
    expect(check({ fee: 6001, isShareChecked: false })).toBe('');
  });

  it('cannot be compared while the going rates are not known', () => {
    expect(check({ fastest: undefined })).toContain("aren't known");
  });
});
