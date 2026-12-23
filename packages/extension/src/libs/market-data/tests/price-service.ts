import { vi } from 'vitest';
import { findMarkets } from '..';
import type { MarketRef } from '../types';

// A price service for tests, behind a stand-in for `fetch`: it can answer, or
// fail in every way we know of.

const PRICES = 'https://api-v3.ethvm.dev';
const RATES = 'https://mainnet.mewwallet.dev/v2/prices/exchange-rates';

const json = (body: unknown, status = 200) =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
  });
const waiting: ((reason: Error) => void)[] = [];
const hang = () =>
  new Promise<Response>((_, reject) => {
    waiting.push(reject);
  });
/** Ends the requests that got no answer, which later lookups would share. */
export const giveUp = () =>
  waiting.splice(0).forEach(end => end(new Error('gave up')));

/**
 * To be awaited after a test. A lookup it leaves behind would be shared by the
 * next test, or ask the real price service once the stand-in is gone.
 */
export const endLookups = async (...refs: MarketRef[]) => {
  vi.stubGlobal('fetch', async () => {
    throw new Error('This test is over');
  });
  // what the screens were about to ask for
  await new Promise(resolve => setTimeout(resolve));
  giveUp();
  await findMarkets(refs);
};

export const outages: [string, () => Response | Promise<Response>][] = [
  ['cannot be reached', () => Promise.reject(new Error('offline'))],
  ['answers with an HTTP error', () => json({ data: null }, 503)],
  ['answers with an error page', () => json('<html>Bad gateway</html>', 502)],
  ['answers with an error', () => json({ errors: [{ message: 'busy' }] })],
  ['answers with null', () => json('null')],
  [
    'answers in another shape',
    () =>
      json({
        data: {
          getCoinGeckoTokenInfoAll: { id: 'x' },
          getCoinGeckoTokenMarketDataByIds: 'x',
        },
      }),
  ],
  [
    'answers with lists of nonsense',
    () =>
      json({
        data: {
          getCoinGeckoTokenInfoAll: [null, 1, {}],
          getCoinGeckoTokenMarketDataByIds: [1, {}, { id: 'ethereum' }],
        },
      }),
  ],
  ['never answers', hang],
];

export interface PriceService {
  /** USD by coin ID; null is a coin it knows without a price */
  prices: Record<string, unknown>;
  /** platforms by coin ID */
  coins: Record<string, Record<string, string>>;
  rates: unknown;
  /** set to fail everything, or only one part */
  outage: null | (() => Response | Promise<Response>);
  down: { coins?: boolean; prices?: boolean; rates?: boolean };
  asked: string[];
  /** other addresses, for the networks' own lookups */
  other: (url: string, init?: RequestInit) => unknown;
}

export const points = Array.from({ length: 60 }, (_, i) => 100 + i);
const market = (id: string, price: unknown) => ({
  id,
  symbol: id.slice(0, 4),
  name: id,
  image: `https://img.example/${id}.png`,
  price_change_percentage_24h: 1.5,
  price_change_percentage_24h_in_currency: 1.5,
  sparkline_in_24h: { price: points },
  current_price: price,
});

export const startPriceService = (): PriceService => {
  const service: PriceService = {
    prices: {},
    coins: {},
    rates: [
      { fiat_currency: 'USD', exchange_rate: '1' },
      { fiat_currency: 'EUR', exchange_rate: '0.5' },
    ],
    outage: null,
    down: {},
    asked: [],
    other: url => {
      throw new Error(`Nothing at ${url}`);
    },
  };
  const isDown = (part: keyof PriceService['down']) =>
    service.outage && (!Object.keys(service.down).length || service.down[part]);
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (url.startsWith(RATES)) {
      service.asked.push('rates');
      return isDown('rates') ? service.outage!() : json(service.rates);
    }
    if (url !== PRICES) {
      const body = await service.other(url, init);
      return body instanceof Response ? body : json(body);
    }
    const { query } = JSON.parse(String(init?.body));
    if (query.includes('getCoinGeckoTokenInfoAll')) {
      service.asked.push('coins');
      if (isDown('coins')) return service.outage!();
      const getCoinGeckoTokenInfoAll = Object.entries(service.coins).map(
        ([id, platforms]) => ({
          id,
          symbol: id,
          name: id,
          platforms: Object.entries(platforms).map(([platform, address]) => ({
            platform,
            address,
          })),
        }),
      );
      return json({ data: { getCoinGeckoTokenInfoAll } });
    }
    const ids: string[] = JSON.parse(
      query.match(/coinGeckoTokenIds: (\[.*?\])/)[1],
    );
    service.asked.push(ids.join());
    if (isDown('prices')) return service.outage!();
    return json({
      data: {
        getCoinGeckoTokenMarketDataByIds: ids.map(id =>
          id in service.prices ? market(id, service.prices[id]) : null,
        ),
      },
    });
  });
  return service;
};
