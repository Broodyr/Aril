import { describe, expect, it, vi } from 'vitest';
import { createApp } from 'vue';
import { createPinia } from 'pinia';
import * as filters from '@action/utils/filters';
import { toFeeInfo } from '@/providers/common/libs/fee-info';
import { defaultGasCostVals } from '@/providers/common/libs/default-vals';
import { GasPriceTypes } from '@/providers/common/types';
import type { Price } from '@/libs/market-data/types';
import SendFee from '@/providers/common/ui/send-transaction/send-fee-select.vue';
import VerifyFee from '@/providers/common/ui/verify-transaction/verify-transaction-fee.vue';
import FeeItem from '../components/transaction-fee-item.vue';

vi.mock('webextension-polyfill', () => ({ default: {} }));

const show = (component: any, props: any) => {
  const page = document.createElement('div');
  const app = createApp(component, props);
  app.config.globalProperties.$filters = filters as any;
  app.use(createPinia()).mount(page);
  return page.textContent!.replace(/\s+/g, ' ').trim();
};
const allFees = (price: Price | undefined) => ({
  [GasPriceTypes.ECONOMY]: toFeeInfo('0.001', 'ETH', price),
  [GasPriceTypes.REGULAR]: toFeeInfo('0.002', 'ETH', price),
  [GasPriceTypes.FAST]: toFeeInfo('0.003', 'ETH', price),
  [GasPriceTypes.FASTEST]: toFeeInfo('0.004', 'ETH', price),
});

describe('a network fee', () => {
  it.each([
    ['has a price', 2000, '$2.00'],
    ['has none', null, 'No price'],
    ['is still being priced', undefined, '~'],
  ])('that %s', (_name, price, expected) => {
    const fee = toFeeInfo('0.001', 'ETH', price);
    for (const component of [SendFee, VerifyFee]) {
      const text = show(component, { fee });
      expect(text).toContain(expected);
      expect(text).toContain('0.001');
      expect(text).not.toContain('$0.00');
    }
  });

  it('is not $0.00 before the first estimate', () => {
    expect(show(SendFee, { fee: defaultGasCostVals.REGULAR })).not.toContain(
      '$',
    );
  });

  it('is compared in the coin without a price', () => {
    const difference = (type: GasPriceTypes, price: Price | undefined) =>
      show(FeeItem, {
        allFees: allFees(price),
        type,
        selected: GasPriceTypes.REGULAR,
      });
    expect(difference(GasPriceTypes.FAST, 2000)).toContain('+$2.00');
    expect(difference(GasPriceTypes.ECONOMY, 2000)).toContain('-$2.00');
    expect(difference(GasPriceTypes.FAST, null)).toContain('+0.001 ETH');
    expect(difference(GasPriceTypes.ECONOMY, null)).toContain('-0.001 ETH');
  });
});
