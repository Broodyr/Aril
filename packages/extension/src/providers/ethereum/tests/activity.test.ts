import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getPrice } from '../libs/transaction/decoder';
import handler from '../libs/activity-handlers/providers/etherscan';
import { ACCOUNT, network, SPENDER, TOKEN, words } from './helpers';

const { state } = vi.hoisted(() => ({
  state: { list: [] as any[], market: (): any => [{ current_price: 3000 }] },
}));
vi.mock('webextension-polyfill', () => ({ default: {} }));
vi.mock('@/libs/cache-fetch', () => ({
  default: async () => ({ status: '1', result: state.list }),
}));
vi.mock('@/libs/market-data', () => ({
  default: class {
    getMarketData = async () => state.market();
    getMarketInfoByContracts = async () => state.market();
  },
}));
vi.mock('../libs/assets-handlers/token-lists', () => ({
  getKnownNetworkTokens: async () => ({}),
}));

const net: any = {
  ...network,
  coingeckoID: 'ethereum',
  api: async () => ({
    getTokenInfo: async () => ({ name: 'Zero', symbol: 'ZERO', decimals: 0 }),
  }),
};
const row = (fields: any) => ({
  blockHash: '0x1',
  blockNumber: '1',
  contractAddress: '',
  input: '0x',
  gasPrice: '1',
  from: ACCOUNT,
  to: SPENDER,
  gas: '1',
  gasUsed: '1',
  nonce: '0',
  isError: '0',
  hash: '0x1',
  value: '1',
  timeStamp: '1',
  ...fields,
});

beforeEach(() => {
  state.market = () => [{ current_price: 3000 }];
});

describe('Ethereum activity', () => {
  it('lists a contract creation with the others', async () => {
    state.list = [
      row({}),
      row({ to: '', contractAddress: TOKEN, input: '0x6080' }),
      row({ to: '', input: '0x6080', nonce: '1' }),
      row({ input: '' }),
    ];
    const list = await handler(net, ACCOUNT);
    expect(list.map(({ to }) => to)).toEqual([
      SPENDER,
      TOKEN,
      expect.stringMatching(/^0x[0-9a-f]{40}$/),
      SPENDER,
    ]);
  });

  it.each([
    ['has none', () => [null]],
    [
      'is down',
      () => {
        throw new Error('down');
      },
    ],
  ])('lists everything when the price service %s', async (_name, market) => {
    state.market = market;
    state.list = [
      row({}),
      row({
        to: TOKEN,
        value: '0',
        input: `0xa9059cbb${words(SPENDER, 100n)}`,
      }),
    ];
    const list = await handler(net, ACCOUNT);
    expect(list).toMatchObject([
      { token: { symbol: 'ETH', price: '0' } },
      { to: SPENDER, value: '0x64', token: { symbol: 'ZERO', decimals: 0 } },
    ]);
    expect(await getPrice(net)).toBeUndefined();
  });

  it('does not list an amount it cannot read exactly', async () => {
    state.list = [
      row({ to: TOKEN, value: '0', input: `0xa9059cbb${words(SPENDER)}ff` }),
    ];
    expect(await handler(net, ACCOUNT)).toMatchObject([
      { to: TOKEN, value: '0x0', token: { symbol: 'ETH' } },
    ]);
  });
});
