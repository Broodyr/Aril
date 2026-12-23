import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App, Component, createApp } from 'vue';
import { createPinia, Pinia } from 'pinia';
import { createMemoryHistory, createRouter } from 'vue-router';
import { CoingeckoPlatform, SignerType, WalletType } from '@enkryptcom/types';
import * as filters from '@action/utils/filters';
import { clearStored } from '@/libs/common/tests/memory-browser-storage';
import {
  endLookups,
  outages,
  PriceService,
  startPriceService,
} from '@/libs/market-data/tests/price-service';
import { findMarkets } from '@/libs/market-data';
import { priceAssets } from '@/libs/market-data/prices';
import NetworksState from '@/libs/networks-state';
import { TokensState } from '@/libs/tokens-state';
import { TokenType } from '@/libs/tokens-state/types';
import { portfolioCache } from '@/libs/portfolio';
import ethereum from '@/providers/ethereum/networks/eth';
import bitcoin from '@/providers/bitcoin/networks/bitcoin';
import litecoin from '@/providers/bitcoin/networks/litecoin';
import polkadot from '@/providers/polkadot/networks/polkadot';
import solana from '@/providers/solana/networks/solana';
import { CustomEvmNetwork } from '@/providers/ethereum/types/custom-evm-network';
import { NATIVE_TOKEN_ADDRESS } from '@/providers/ethereum/libs/common';
import { useNetworksStore } from '@action/store/networks-store';
import { useCurrencyStore } from '@action/views/settings/store';
import NetworkAssets from '@action/views/network-assets/index.vue';
import Portfolio from '@action/views/portfolio/index.vue';
import AssetDetail from '@action/views/asset-detail-view/index.vue';
import SendEthereum from '@/providers/ethereum/ui/send-transaction/index.vue';
import SendBitcoin from '@/providers/bitcoin/ui/send-transaction/index.vue';
import SendPolkadot from '@/providers/polkadot/ui/send-transaction/index.vue';
import SendSolana from '@/providers/solana/ui/send-transaction/index.vue';

// What the wallet's screens show without prices: all four chains, and every
// way the price service can fail. The networks' nodes are stand-ins.

const { state } = vi.hoisted(() => {
  // jsdom brings its own binary types, which the crypto libraries refuse
  globalThis.Uint8Array = Object.getPrototypeOf(Buffer);
  globalThis.ArrayBuffer = Buffer.alloc(1).buffer.constructor as any;
  return { state: { accounts: [] as any[] } };
});
vi.mock('webextension-polyfill', () => ({ default: {} }));
vi.mock(
  '@/libs/common/browser-storage',
  () => import('@/libs/common/tests/memory-browser-storage'),
);
vi.mock('@/libs/keyring/public-keyring', () => ({
  default: class {
    getAccounts = async (types: SignerType[]) =>
      state.accounts.filter(a => types.includes(a.signerType));
  },
}));
// can't be loaded outside the build
vi.mock('@solana-developers/helpers', () => ({}));
vi.mock('vue-echarts', () => ({
  default: { template: '<i class="chart" />' },
}));
vi.mock('@/providers/ethereum/libs/transaction', () => ({
  default: class {
    // 0.001 ETH
    prepareTiers = async () => {
      const tier = { fee: 10n ** 15n };
      return {
        tiers: { ECONOMY: tier, REGULAR: tier, FAST: tier, FASTEST: tier },
      };
    };
  },
}));
vi.mock('@/providers/ethereum/libs/assets-handlers/solanachain', async () => {
  const { NATIVE_TOKEN_ADDRESS } =
    await import('@/providers/ethereum/libs/common');
  return {
    default: async () => [
      { contract: NATIVE_TOKEN_ADDRESS, balance: '0x77359400' }, // 2 SOL
      { contract: 'Mint111', balance: '0x5' },
    ],
  };
});
vi.mock('@/providers/solana/ui/libs/get-priority-fees', () => ({
  default: async () => ({ high: 0 }),
}));

const EVM = '0x9858effd232b4033e47d90003d41ec34ecaeda94';
const DOT = '5DAAnrj7VHTznn2AWBemMuyBwZWs6FNFjdyVXUeYum3PTXFy';
const SOL = 'HAgk14JpMQLgt6rVgv7cBQFJWFto5Dqxi472uT3DKpqk';
const BTC = 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu';
const LTC = 'ltc1qjmxnz78nmc8nq77wuxh25n2es7rzm5c2rkk4wh';
const TOKEN = '0x00000000000000000000000000000000000000aa';
const UNLISTED = '0x00000000000000000000000000000000000000bb';

const account = (address: string, signerType: SignerType) => ({
  address,
  signerType,
  name: 'Account 1',
  walletType: WalletType.mnemonic,
  basePath: "m/84'/0'",
});
const added = new CustomEvmNetwork({
  name_long: 'Added',
  chainID: '0x9999',
  currencyName: 'ADD',
  currencyNameLong: 'Added coin',
  node: 'https://added.example',
});
const accountInfo = { data: { free: 30_000_000_000n } }; // 3 DOT
const polkadotApi = {
  query: { system: { account: async () => accountInfo } },
};
const bitcoinApi = (balance: string) => async () => ({
  getBalance: async () => balance,
  getCoins: async () => [],
  getChangeAddress: async () => ({ address: BTC }),
  getUnusedChangeAddresses: async () => [],
});
const nodes: [any, () => Promise<any>][] = [
  [
    ethereum,
    async () => ({
      getBalance: async () => '0x1bc16d674ec80000', // 2 ETH
      getTokenInfo: async () => ({
        name: 'Unlisted',
        symbol: 'UNL',
        decimals: 0,
      }),
    }),
  ],
  [added, async () => ({ getBalance: async () => '0x1bc16d674ec80000' })],
  [bitcoin, bitcoinApi('150000000')],
  [litecoin, bitcoinApi('250000000')],
  [polkadot, async () => ({ api: polkadotApi })],
  [
    solana,
    async () => ({
      api: { web3: { getMinimumBalanceForRentExemption: async () => 890880 } },
      getTokenInfoBatch: async () => ({
        Mint111: { name: 'A mint', symbol: 'MINT', decimals: 0 },
      }),
    }),
  ],
];

// jsdom doesn't draw the accounts' pictures
HTMLCanvasElement.prototype.getContext = (() => ({
  fillRect: () => {},
})) as any;
HTMLCanvasElement.prototype.toDataURL = () => 'data:,';

let service: PriceService;
let apps: App[] = [];
let root: HTMLElement;
let pinia: Pinia;
const mount = async (component: Component, props = {}, params = {}) => {
  const page = document.createElement('div');
  root.append(page);
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/:id/:tokenData?', name: 'send-transaction', component: {} },
      { path: '/x/:any(.*)*', name: 'activity', component: {} },
    ],
  });
  await router.push({
    name: 'send-transaction',
    params: { id: 'x', ...params },
  });
  const app = createApp(component, props);
  app.config.globalProperties.$filters = filters as any;
  app.config.warnHandler = () => {};
  app.use(pinia).use(router).mount(page);
  apps.push(app);
  return page;
};
/** Screens take a while when the computer is busy with other tests. */
vi.setConfig({ testTimeout: 30_000 });
const eventually = (check: () => void) => vi.waitFor(check, 10_000);
const text = (page: Element) =>
  page.textContent!.replace(/\s+/g, ' ').replace(/ /g, ' ');
const shows = (page: Element, ...expected: string[]) =>
  eventually(() => {
    for (const part of expected) expect(text(page)).toContain(part);
  });
const button = (page: Element, title: string) =>
  Array.from(page.querySelectorAll('a, button')).find(
    el => el.textContent!.trim() === title,
  );
const header = (address: string, signerType: SignerType, balance: string) => ({
  activeAccounts: [account(address, signerType)],
  inactiveAccounts: [],
  selectedAccount: account(address, signerType),
  activeBalances: [balance],
});

const chains = [
  ['Ethereum', ethereum, EVM, SignerType.secp256k1, 'ETH', SendEthereum],
  ['an added network', added, EVM, SignerType.secp256k1, 'ADD', SendEthereum],
  ['Bitcoin', bitcoin, BTC, SignerType.secp256k1btc, 'BTC', SendBitcoin],
  ['Litecoin', litecoin, LTC, SignerType.secp256k1btc, 'LTC', SendBitcoin],
  ['Polkadot', polkadot, DOT, SignerType.sr25519, 'DOT', SendPolkadot],
  ['Solana', solana, SOL, SignerType.ed25519sol, 'SOL', SendSolana],
] as const;

beforeEach(async () => {
  await clearStored();
  vi.spyOn(portfolioCache, 'get').mockReturnValue(undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  for (const [network, api] of nodes)
    vi.spyOn(network, 'api').mockImplementation(api);
  for (const network of [bitcoin, litecoin])
    vi.spyOn(network, 'feeHandler').mockResolvedValue({
      ECONOMY: 1,
      REGULAR: 2,
      FAST: 3,
      FASTEST: 4,
    });
  state.accounts = [
    account(EVM, SignerType.secp256k1),
    account(BTC, SignerType.secp256k1btc),
    account(DOT, SignerType.sr25519),
    account(SOL, SignerType.ed25519sol),
  ];
  service = startPriceService();
  service.prices = {
    ethereum: 3000,
    bitcoin: 100_000,
    litecoin: 80,
    polkadot: 4,
    solana: 150,
    token: 2,
  };
  service.coins = {
    token: { [CoingeckoPlatform.Ethereum]: TOKEN },
  };
  service.other = url => {
    if (url.startsWith('https://tokenbalance.mewapi.io/eth'))
      return {
        result: [
          { contract: NATIVE_TOKEN_ADDRESS, balance: '0x1bc16d674ec80000' },
          { contract: TOKEN, balance: '0x7' },
          { contract: UNLISTED, balance: '0x9' },
        ],
      };
    if (url.startsWith('https://tokens.coingecko.com/ethereum/'))
      return {
        tokens: [
          {
            address: TOKEN,
            name: 'Listed',
            symbol: 'LST',
            decimals: 0,
            logoURI: 'https://img.example/list.png',
          },
        ],
      };
    return { tokens: [] };
  };
  root = document.createElement('div');
  root.id = 'app'; // dialogs open in it
  document.body.append(root);
  pinia = createPinia();
});
afterEach(async () => {
  apps.forEach(app => app.unmount());
  apps = [];
  root.remove();
  document.body.textContent = '';
  await endLookups(
    ...nodes.map(([{ coingeckoID }]) => ({ id: coingeckoID ?? '' })),
    { id: 'token' },
    { platform: CoingeckoPlatform.Ethereum, contract: TOKEN },
  );
  // the stand-in for `fetch` stays: no test may reach the real services
  vi.restoreAllMocks();
});

// M15
describe.each(outages)('when the price service %s', (_name, outage) => {
  beforeEach(() => {
    service.outage = outage;
  });

  it.each(chains)('%s has its balances', async (_chain, network, address) => {
    const assets = await network.getAllTokenInfo(address);
    expect(Number(assets[0].balancef)).toBeGreaterThan(0);
    expect(assets[0].price).toBeUndefined();
    const tokens = await network.getAllTokens(address);
    expect(tokens[0].price).toBeUndefined();
  });

  it.each(chains)(
    'the screens of %s work',
    async (_chain, network, address, signer, symbol, Send) => {
      const accountInfo = header(address, signer, '2');
      const view = await mount(NetworkAssets, { network, accountInfo });
      const send = await mount(Send, { network, accountInfo });
      await shows(view, symbol);
      await shows(send, symbol, 'Fee:');
      expect(button(send, 'Send')).toBeTruthy();
      expect(text(view)).not.toContain('Loading assets failed');
      expect(text(view)).not.toMatch(/\$|NaN|undefined/);
    },
  );
});

describe('without prices', () => {
  beforeEach(() => {
    service.prices = {};
  });

  // S40
  it.each(chains)(
    '%s says "No price", never $0.00',
    async (_chain, network, address, signer, symbol, Send) => {
      const accountInfo = header(address, signer, '2');
      const view = await mount(NetworkAssets, { network, accountInfo });
      const send = await mount(Send, { network, accountInfo });
      await eventually(() =>
        // the header, and the coin's row
        expect(text(view).match(/No price/g)?.length).toBeGreaterThan(1),
      );
      expect(text(view)).toContain(symbol);
      expect(text(view)).not.toContain('$');
      await eventually(() =>
        expect(text(send.querySelector('.send-input-amount')!)).toContain(
          'No price',
        ),
      );
      expect(text(send)).not.toContain('$');
    },
  );

  it('the detail of a token says so too', async () => {
    const { assets } = await priceAssets(await ethereum.getAllTokenInfo(EVM));
    await mount(AssetDetail, { token: assets[1], modelValue: true });
    await eventually(() => expect(text(document.body)).toContain('No price'));
    expect(text(document.body)).not.toMatch(/\$|≈/);
  });

  // M16
  it('tokens are listed although none has a price', async () => {
    const assets = await ethereum.getAllTokenInfo(EVM);
    expect(assets.map(a => a.symbol)).toEqual(['ETH', 'LST', 'UNL']);
    const priced = await priceAssets(assets);
    expect(priced.failed).toBe(false);
    expect(priced.assets.map(a => [a.symbol, a.price])).toEqual([
      ['ETH', null],
      ['LST', null],
      ['UNL', null],
    ]);
  });
});

describe('with prices', () => {
  it('fills them in once they come', async () => {
    let answer = () => {};
    const slow = new Promise<void>(resolve => (answer = resolve));
    const real = fetch;
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (url === 'https://api-v3.ethvm.dev') await slow;
      return real(url, init);
    });
    const accountInfo = header(EVM, SignerType.secp256k1, '2');
    const props = { network: ethereum, accountInfo };
    const view = await mount(NetworkAssets, props);
    const send = await mount(SendEthereum, props);
    await shows(view, 'LST');
    await shows(send, 'Fee: ~0.001 ETH');
    expect(text(view)).not.toMatch(/\$|No price/);
    answer();
    await shows(view, '$6,000.00', '$14.00', '$2.00');
    expect(text(view).match(/No price/g)).toHaveLength(1); // UNL
    await shows(send, 'Fee: $3.000.001 ETH');
    expect(view.querySelectorAll('.chart')).toHaveLength(3);
  });

  it('shows $0.00 for an amount of nothing', async () => {
    vi.spyOn(bitcoin, 'api').mockImplementation(bitcoinApi('0') as any);
    const accountInfo = header(BTC, SignerType.secp256k1btc, '0');
    const view = await mount(NetworkAssets, { network: bitcoin, accountInfo });
    await shows(view, '$100,000.00', '$0.00');
    expect(text(view)).not.toContain('No price');
  });

  it('does not put another sign before dollars without its rate', async () => {
    const app = createApp({}).use(pinia);
    app.mount(document.createElement('div'));
    const store = useCurrencyStore();
    store.currentSelectedCurrency = 'EUR';
    expect(filters.parseCurrency(10)).toBe('$10.00');
    store.currencyList = [
      { fiat_currency: 'EUR', exchange_rate: 0.5, img: '' },
    ];
    expect(filters.parseCurrency(10)).toContain('€');
    expect(filters.parseCurrency(10)).toContain('5');
  });
});

describe('the portfolio', () => {
  const open = async () => {
    const state = new NetworksState();
    for (const { name } of [ethereum, bitcoin, polkadot, solana])
      await state.setNetworkStatus(name, true);
    const page = await mount(Portfolio);
    await useNetworksStore().setActiveNetworks();
    return page;
  };

  it('sums what has a price, and says what it leaves out', async () => {
    const page = await open();
    // 6000 ETH + 14 LST + 150,000 BTC + 12 DOT + 300 SOL
    await shows(page, '$156,326.00', 'Leaves out 2 tokens without a price');
    await shows(page, '$6,014.00 + 1 unpriced', '$300.00 + 1 unpriced');
  });

  it.each(outages)('has its balances when the service %s', async (_n, down) => {
    service.outage = down;
    const page = await open();
    await shows(page, '2 ETH', '1.5 BTC', '3 DOT', '2 SOL', '7 LST');
    expect(text(page)).not.toMatch(/\$|Couldn't load/);
  });

  it('has no total without any price', async () => {
    service.prices = {};
    const page = await open();
    await shows(page, 'Leaves out 7 tokens without a price');
    expect(text(page.querySelector('.portfolio__total')!)).toContain(
      'No price',
    );
    expect(text(page)).not.toContain('$');
  });
});

describe('Ethereum Send', () => {
  const props = {
    network: ethereum,
    accountInfo: header(EVM, SignerType.secp256k1, '2'),
  };

  it('says when the balances cannot be loaded, and tries again', async () => {
    const { other } = service;
    service.other = url =>
      url.includes('tokenbalance') ? { error: 'node down' } : other(url);
    const page = await mount(SendEthereum, props);
    await shows(page, "Couldn't load your balances", 'node down');
    expect(button(page, 'Send')).toBeUndefined();
    service.other = other;
    button(page, 'Try again')!.dispatchEvent(
      new MouseEvent('click', { bubbles: true }),
    );
    await shows(page, 'Fee: $3.000.001 ETH');
    expect(text(page)).not.toContain("Couldn't load");
    expect(button(page, 'Send')).toBeTruthy();
  });

  it('does not offer another coin for a token that is missing', async () => {
    const page = await mount(SendEthereum, props, {
      tokenData: JSON.stringify({ contract: `0x${'12'.repeat(20)}` }),
    });
    await shows(page, "Couldn't load your balances", 'missing');
    expect(button(page, 'Try again')).toBeTruthy();
  });
});

it('asks for nothing the assets have no market for', async () => {
  const [asset] = await added.getAllTokenInfo(EVM);
  expect(asset.market).toBeUndefined();
  expect(await findMarkets([asset.market])).toEqual({
    markets: [null],
    failed: false,
  });
  expect(service.asked).toEqual([]);
});

describe('with a node that never answers', () => {
  const silent = () => new Promise<never>(() => {});
  /** What a lookup comes to once every time limit has passed. */
  const inTheEnd = async <T>(lookup: Promise<T>) => {
    const settled = lookup.then(
      value => ({ value, error: undefined }),
      (error: Error) => ({ value: undefined, error: error.message }),
    );
    await vi.advanceTimersByTimeAsync(60_000);
    return Promise.race([settled, Promise.resolve('still waiting' as const)]);
  };
  const addToken = () =>
    new TokensState().addErc20Token(added.name, {
      type: TokenType.ERC20,
      name: 'Mine',
      symbol: 'MINE',
      address: TOKEN,
      decimals: 0,
      icon: '',
    });
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('the coin and the listed tokens still load', async () => {
    vi.mocked(ethereum.api).mockResolvedValue({ getTokenInfo: silent } as any);
    const found: any = await inTheEnd(ethereum.getAllTokenInfo(EVM));
    expect(found.value?.map((a: any) => [a.symbol, a.balancef])).toEqual([
      ['ETH', '2'],
      ['LST', '7'],
    ]);
  });

  it('an account’s Solana still loads', async () => {
    vi.mocked(solana.api).mockResolvedValue({
      getTokenInfoBatch: silent,
    } as any);
    const found: any = await inTheEnd(solana.getAllTokenInfo(SOL));
    expect(found.value?.map((a: any) => a.symbol)).toEqual(['SOL']);
  });

  it.each([
    ['never comes', silent],
    ['fails', () => Promise.reject(new Error('reverted'))],
  ])(
    'an added token whose balance %s doesn’t hide the rest',
    async (_, call) => {
      await addToken();
      class Contract {
        methods = { balanceOf: () => ({ call }) };
      }
      vi.mocked(added.api).mockResolvedValue({
        getBalance: async () => '0x1bc16d674ec80000',
        web3: { Contract },
      } as any);
      const found: any = await inTheEnd(added.getAllTokenInfo(EVM));
      expect(
        found.value?.map((a: any) => [a.symbol, a.balancef, a.market]),
      ).toEqual([
        ['ADD', '2', undefined],
        // no balance, so nothing it could be worth either
        ['MINE', '~', undefined],
      ]);
    },
  );

  it('the coin itself is an error, not an endless wait', async () => {
    vi.mocked(added.api).mockResolvedValue({ getBalance: silent } as any);
    expect(await inTheEnd(added.getAllTokenInfo(EVM))).toMatchObject({
      error: expect.stringContaining('Added'),
    });
    const accountInfo = header(EVM, SignerType.secp256k1, '2');
    const send = await mount(SendEthereum, { network: added, accountInfo });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(text(send)).toContain('Try again');
  });
});
