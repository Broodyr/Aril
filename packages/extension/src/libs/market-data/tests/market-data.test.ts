// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CoingeckoPlatform } from '@enkryptcom/types';
import { clearStored } from '@/libs/common/tests/memory-browser-storage';
import { outages, PriceService, startPriceService } from './price-service';

vi.mock(
  '@/libs/common/browser-storage',
  () => import('@/libs/common/tests/memory-browser-storage'),
);

const MINUTE = 60_000;
const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';
const SPAM = '0x00000000000000000000000000000000000000aa';
const ETHEREUM = CoingeckoPlatform.Ethereum;

let service: PriceService;
/** as another page of the wallet, which shares only what is stored */
let pages = 0;
const openPage = async () => {
  const { default: MarketData, findMarkets } = (await import(
    /* @vite-ignore */ `../index.ts?page=${++pages}`
  )) as typeof import('..');
  return Object.assign(new MarketData(), { findMarkets });
};
const later = (ms: number) => vi.setSystemTime(Date.now() + ms);
/** the answer, however long the service takes */
const settled = async <T>(lookup: Promise<T>): Promise<T> => {
  let isDone = false;
  const done = lookup.finally(() => (isDone = true));
  while (!isDone) await vi.advanceTimersByTimeAsync(1000);
  return done;
};

beforeEach(async () => {
  await clearStored();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  service = startPriceService();
  service.prices = { ethereum: 3000, bitcoin: 100_000, 'usd-coin': 0.9998 };
  service.coins = {
    ethereum: {},
    'usd-coin': { [ETHEREUM]: USDC.toLowerCase() },
    listed: { [ETHEREUM]: '0x00000000000000000000000000000000000000bb' },
  };
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('prices', () => {
  it('are numbers, or null', async () => {
    service.prices = { a: 2, zero: 0, none: null, text: '3', minus: -1 };
    const page = await openPage();
    const ids = ['a', 'zero', 'none', 'text', 'minus', 'unknown', ''];
    const markets = await page.getMarketData(ids);
    expect(markets.map(m => m?.current_price ?? null)).toEqual([
      2,
      null,
      null,
      null,
      null,
      null,
      null,
    ]);
    expect(await page.getTokenPrice('a')).toBe(2);
    expect(await page.getTokenPrice('zero')).toBeNull();
  });

  it('are asked for once by lookups at the same time', async () => {
    const page = await openPage();
    await Promise.all([
      page.getTokenPrice('ethereum'),
      page.getTokenPrice('ethereum'),
      page.getMarketData(['ethereum', 'bitcoin']),
    ]);
    expect(service.asked.sort()).toEqual(['bitcoin', 'ethereum']);
  });

  // M16
  it('have an entry for every contract, also when none has a price', async () => {
    const page = await openPage();
    expect(await page.getMarketInfoByContracts([SPAM], ETHEREUM)).toEqual({
      [SPAM]: null,
    });
    const found = await page.getMarketInfoByContracts([SPAM, USDC], ETHEREUM);
    expect(Object.keys(found)).toEqual([SPAM, USDC]);
    expect(found[SPAM]).toBeNull();
    expect(found[USDC]).toMatchObject({ id: 'usd-coin' });
    expect(await page.getMarketInfoByContracts([USDC], undefined)).toEqual({
      [USDC]: null,
    });
  });

  it('do not mix up Solana mints that differ in case', async () => {
    service.coins.real = { [CoingeckoPlatform.Solana]: 'AbC' };
    service.prices.real = 1;
    const page = await openPage();
    const found = await page.getMarketInfoByContracts(
      ['AbC', 'abc'],
      CoingeckoPlatform.Solana,
    );
    expect(found.AbC?.current_price).toBe(1);
    expect(found.abc).toBeNull();
  });
});

describe.each(outages)('when the price service %s', (_name, outage) => {
  beforeEach(() => {
    service.outage = outage;
  });

  it('finds nothing, and says that it failed', async () => {
    const page = await openPage();
    const refs = [
      { id: 'bitcoin' },
      { platform: ETHEREUM, contract: USDC },
      undefined,
    ];
    expect(await settled(page.findMarkets(refs))).toEqual({
      markets: [null, null, null],
      failed: true,
    });
    expect(
      await settled(page.getMarketInfoByContracts([USDC, SPAM], ETHEREUM)),
    ).toEqual({ [USDC]: null, [SPAM]: null });
    expect(await settled(page.getTokenPrice('bitcoin'))).toBeNull();
  });

  it('asks again once it is back', async () => {
    const page = await openPage();
    await settled(page.getMarketInfoByContracts([USDC], ETHEREUM));
    service.outage = null;
    const found = await page.getMarketInfoByContracts([USDC], ETHEREUM);
    expect(found[USDC]?.current_price).toBe(0.9998);
  });

  it('keeps the prices it had, for an hour', async () => {
    service.outage = null;
    await (await openPage()).getMarketInfoByContracts([USDC], ETHEREUM);
    service.outage = outage;
    later(30 * MINUTE);
    const page = await openPage();
    const refs = [{ platform: ETHEREUM, contract: USDC }];
    const known = await settled(page.findMarkets(refs));
    expect(known.markets[0]?.current_price).toBe(0.9998);
    expect(known.failed).toBe(false);
    later(31 * MINUTE);
    expect(await settled(page.findMarkets(refs))).toEqual({
      markets: [null],
      failed: true,
    });
  });

  it('still knows the coins when only their list fails', async () => {
    service.outage = null;
    await (await openPage()).getMarketInfoByContracts([USDC], ETHEREUM);
    service.outage = outage;
    service.down = { coins: true };
    service.prices['usd-coin'] = 0.98;
    later(48 * 60 * MINUTE);
    const page = await openPage();
    const found = await settled(
      page.getMarketInfoByContracts([USDC], ETHEREUM),
    );
    expect(found[USDC]?.current_price).toBe(0.98);
  });
});

describe('exchange rates', () => {
  it.each([
    ...outages,
    ['has none', () => new Response('[]')] as (typeof outages)[number],
  ])('stay when the service %s', async (_name, outage) => {
    const page = await openPage();
    service.outage = outage;
    expect(await settled(page.getExchangeRates())).toEqual([]);
    service.outage = null;
    const rates = await page.getExchangeRates();
    expect(rates).toMatchObject([
      { fiat_currency: 'USD', exchange_rate: 1 },
      { fiat_currency: 'EUR', exchange_rate: 0.5 },
    ]);
    service.outage = outage;
    expect(await settled((await openPage()).getExchangeRates())).toEqual(rates);
  });

  it('leave out what is not a rate', async () => {
    service.rates = [
      null,
      { fiat_currency: 'EUR', exchange_rate: '0' },
      { fiat_currency: 'JPY' },
      { fiat_currency: 'CAD', exchange_rate: '1.4' },
    ];
    const rates = await (await openPage()).getExchangeRates();
    expect(rates.map(r => r.fiat_currency)).toEqual(['CAD']);
  });
});
