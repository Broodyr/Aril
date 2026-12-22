// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CoingeckoPlatform } from '@enkryptcom/types';
import {
  giveUp,
  outages,
  startPriceService,
} from '@/libs/market-data/tests/price-service';
import method from '../methods/wallet_watchAsset';
import { network, TOKEN } from './helpers';

vi.mock('webextension-polyfill', () => ({ default: {} }));
vi.mock(
  '@/libs/common/browser-storage',
  () => import('@/libs/common/tests/memory-browser-storage'),
);

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.useFakeTimers();
});
afterEach(() => {
  giveUp();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it.each(outages)(
  'a site can offer a token when the price service %s',
  async (_name, outage) => {
    startPriceService().outage = outage;
    const popup = vi.fn(async () => true);
    const asked = method.run({
      provider: { UIRoutes: {} },
      network: {
        ...network,
        coingeckoPlatform: CoingeckoPlatform.Ethereum,
        api: async () => ({
          getTokenInfo: async () => ({
            name: 'Token',
            symbol: 'TKN',
            decimals: 6,
          }),
        }),
      },
      site: { origin: 'https://dapp.example' },
      params: TOKEN,
      popup,
    } as any);
    await vi.advanceTimersByTimeAsync(3000);
    expect(await asked).toBe(true);
    expect(popup.mock.calls[0]).toMatchObject([
      undefined,
      [{ symbol: 'TKN', decimals: 6, icon: network.icon }, '', null, 'ETH'],
    ]);
  },
);
