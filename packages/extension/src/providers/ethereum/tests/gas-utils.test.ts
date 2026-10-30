import { describe, it, expect } from 'vitest';
import { GasPriceTypes } from '@/providers/common/types';
import { getBaseFeeBasedOnType } from '../libs/transaction/gas-utils';

describe('Fork EVM base fee tiers', () => {
  it('scales multi-word base fees exactly', () => {
    // 1 gwei spans two 26-bit BN words; muln(1.25) gave 1216445568.
    const oneGwei = '1000000000';
    expect(
      getBaseFeeBasedOnType(oneGwei, GasPriceTypes.ECONOMY).toString(),
    ).toBe('1000000000');
    expect(
      getBaseFeeBasedOnType(oneGwei, GasPriceTypes.REGULAR).toString(),
    ).toBe('1250000000');
    expect(getBaseFeeBasedOnType(oneGwei, GasPriceTypes.FAST).toString()).toBe(
      '1350000000',
    );
    expect(
      getBaseFeeBasedOnType(oneGwei, GasPriceTypes.FASTEST).toString(),
    ).toBe('1450000000');
    expect(
      getBaseFeeBasedOnType('30000000000', GasPriceTypes.REGULAR).toString(),
    ).toBe('37500000000');
  });
});
