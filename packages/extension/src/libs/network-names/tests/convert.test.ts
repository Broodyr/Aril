// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryStorage } from '@enkryptcom/utils';
import BrowserStorage from '@/libs/common/browser-storage';
import {
  clearStored,
  stored,
  storedKeys,
} from '@/libs/common/tests/memory-browser-storage';
import { InternalStorageNamespace as Store } from '@/types/provider';
import { convertNetworkNames } from '../convert';

vi.mock('webextension-polyfill', () => ({ default: {} }));
// both outlast vi.resetModules, as what is stored outlasts a context
const kept = vi.hoisted(() => ({ storage: null as any, utils: null as any }));
vi.mock(
  '@/libs/common/browser-storage',
  async () =>
    (kept.storage ??=
      await import('@/libs/common/tests/memory-browser-storage')),
);
vi.mock(
  '@enkryptcom/utils',
  async original => (kept.utils ??= await original()),
);

const ME = `0x${'aa'.repeat(20)}`;
const OTHER = `0x${'bb'.repeat(20)}`;
const SITE = 'https://dapp.example';
const network = (name: string, chainID: string) => ({
  name,
  chainID,
  name_long: `${name} ${chainID}`,
  currencyName: name.replace('custom-', ''),
  node: `https://${chainID}.example`,
});
const token = (address: string) => ({ type: 'ERC20', name: address, address });
const activity = (transactionHash: string, name: string, timestamp = 1) => ({
  transactionHash,
  network: name,
  timestamp,
  signedTx: '0x01',
});

/** as the version before this one left it */
const before: Record<string, Record<string, any>> = {
  [Store.customNetworksState]: {
    'custom-networks-info': {
      customEvmNetworks: [
        network('custom-ETH', '0x1'), // from before those were refused
        network('custom-ETH', '0x1111'),
        network('custom-ETH', '0x2222'),
        network('custom-XYZ', '0x0A0B'),
      ],
    },
  },
  [Store.networksState]: {
    'network-info': {
      networks: [
        { name: 'MATIC' },
        { name: 'custom-XYZ' },
        { name: 'custom-ETH' },
        { name: 'custom-GONE' },
      ],
      newNetworksVersion: '',
      enabledTestNetworks: [{ name: 'custom-XYZ' }, { name: 'SepoliaETH' }],
      newUsedFeatures: { networks: ['custom-ETH'], swap: [] },
    },
  },
  [Store.domainState]: {
    'provider-info': {
      '': { selectedNetwork: 'custom-XYZ', selectedAddress: ME },
      [SITE]: { selectedNetwork: 'custom-ETH' },
      'https://matic.example': { selectedNetwork: 'MATIC' },
      'https://none.example': { selectedAddress: ME },
    },
  },
  [Store.tokensState]: {
    'custom-tokens': {
      ETH: [token('0x1')],
      'custom-ETH': [token('0x2'), token('0x3')],
      'custom-GONE': [token('0x4')],
    },
  },
  [Store.recentlySentAddresses]: {
    ETH: { addresses: ['0x5'] },
    'custom-ETH': { addresses: ['0x6', '0x7'] },
  },
  [Store.activityState]: {
    [`${ME}-ETH`]: { activity: [activity('0x10', 'ETH')] },
    [`${ME}-custom-ETH`]: {
      activity: [
        activity('0x12', 'custom-ETH', 2),
        activity('0x11', 'custom-ETH', 1),
      ],
    },
    [`${ME}-custom-ETH-cachetime`]: { activity: 5 },
    [`${ME}-ETH-cachetime`]: { activity: 6 },
    [`${OTHER}-custom-XYZ`]: { activity: [activity('0x13', 'custom-XYZ')] },
    [`${OTHER}-custom-GONE`]: { activity: [activity('0x14', 'custom-GONE')] },
  },
};
const after: typeof before = {
  [Store.customNetworksState]: {
    'custom-networks-info': {
      customEvmNetworks: [
        { ...network('custom-ETH', '0x1'), name: 'chain-0x1' },
        { ...network('custom-ETH', '0x1111'), name: 'chain-0x1111' },
        { ...network('custom-ETH', '0x2222'), name: 'chain-0x2222' },
        {
          ...network('custom-XYZ', '0x0A0B'),
          name: 'chain-0xa0b',
          chainID: '0xa0b',
        },
      ],
    },
  },
  [Store.networksState]: {
    'network-info': {
      networks: [
        { name: 'MATIC' },
        { name: 'chain-0xa0b' },
        { name: 'chain-0x1111' },
        { name: 'custom-GONE' },
      ],
      newNetworksVersion: '',
      enabledTestNetworks: [{ name: 'chain-0xa0b' }, { name: 'SepoliaETH' }],
      newUsedFeatures: { networks: ['chain-0x1111'], swap: [] },
    },
  },
  [Store.domainState]: {
    'provider-info': {
      '': { selectedNetwork: 'chain-0xa0b', selectedAddress: ME },
      [SITE]: { selectedNetwork: 'chain-0x1111' },
      'https://matic.example': { selectedNetwork: 'MATIC' },
      'https://none.example': { selectedAddress: ME },
    },
  },
  [Store.tokensState]: {
    'custom-tokens': {
      ETH: [token('0x1')],
      'chain-0x1111': [token('0x2'), token('0x3')],
      'custom-GONE': [token('0x4')],
    },
  },
  [Store.recentlySentAddresses]: {
    ETH: { addresses: ['0x5'] },
    'chain-0x1111': { addresses: ['0x6', '0x7'] },
  },
  [Store.activityState]: {
    [`${ME}-ETH`]: { activity: [activity('0x10', 'ETH')] },
    [`${ME}-chain-0x1111`]: {
      activity: [
        activity('0x12', 'chain-0x1111', 2),
        activity('0x11', 'chain-0x1111', 1),
      ],
    },
    [`${ME}-ETH-cachetime`]: { activity: 6 },
    [`${OTHER}-chain-0xa0b`]: { activity: [activity('0x13', 'chain-0xa0b')] },
    [`${OTHER}-custom-GONE`]: { activity: [activity('0x14', 'custom-GONE')] },
  },
};

const save = async (state: typeof before) => {
  for (const [namespace, entries] of Object.entries(state))
    for (const [key, value] of Object.entries(entries))
      await new BrowserStorage(namespace).set(key, structuredClone(value));
};
const everything = async () => {
  const found: typeof before = {};
  for (const entry of await storedKeys()) {
    const [namespace] = entry.split('/', 1);
    const key = entry.slice(namespace.length + 1);
    (found[namespace] ??= {})[key] = await stored(namespace, key);
  }
  return found;
};
const isBuiltIn = (chainID: string) => Number(chainID) === 1;
const convert = () => convertNetworkNames(isBuiltIn);

beforeEach(async () => {
  await clearStored();
  await save(before);
});
afterEach(() => vi.restoreAllMocks());

describe('converting the names of added networks', () => {
  it('moves everything to the network the name stood for', async () => {
    await convert();
    expect(await everything()).toEqual(after);
  });

  it('changes nothing the second time, or without added networks', async () => {
    await convert();
    const set = vi.spyOn(MemoryStorage.prototype, 'set');
    const remove = vi.spyOn(MemoryStorage.prototype, 'remove');
    await convert();
    expect(set).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
    await clearStored();
    await convertNetworkNames();
    expect(await storedKeys()).toEqual([]);
  });

  it('is done once by contexts that start together', async () => {
    await Promise.all([convert(), convert(), convert()]);
    expect(await everything()).toEqual(after);
  });

  it('loses nothing wherever it is cut short', async () => {
    const { set, remove } = MemoryStorage.prototype as any;
    let isDone = false;
    let cut = 0;
    for (; !isDone; cut++) {
      await clearStored();
      await save(before);
      // from the write after `cut` others on, nothing is written any more
      let writes = 0;
      const guard = (write: any) =>
        function (this: any, ...args: any[]) {
          if (++writes > cut) return Promise.reject(new Error('gone'));
          return write.apply(this, args);
        };
      vi.spyOn(MemoryStorage.prototype, 'set').mockImplementation(guard(set));
      vi.spyOn(MemoryStorage.prototype, 'remove').mockImplementation(
        guard(remove),
      );
      isDone = await convert().then(
        () => true,
        () => false,
      );
      vi.restoreAllMocks();
      if (!isDone) await Promise.all([convert(), convert()]);
      expect(await everything(), `cut after ${cut} writes`).toEqual(after);
    }
    // each store at least, and two writes for what moves to another key
    expect(cut).toBeGreaterThan(9);
  });

  it('adds to what was stored under the new name meanwhile', async () => {
    const [mine] = before[Store.activityState][`${ME}-custom-ETH`].activity;
    await save({
      [Store.tokensState]: {
        'custom-tokens': {
          ...before[Store.tokensState]['custom-tokens'],
          'chain-0x1111': [token('0X3'), token('0x8')],
        },
      },
      [Store.recentlySentAddresses]: {
        'chain-0x1111': { addresses: ['0x9', '0x6'] },
      },
      [Store.activityState]: {
        [`${ME}-chain-0x1111`]: {
          activity: [
            activity('0x20', 'chain-0x1111', 9),
            { ...mine, network: 'chain-0x1111', status: 'success' },
          ],
        },
      },
    });
    await convert();
    const found = await everything();
    expect(
      found[Store.tokensState]['custom-tokens']['chain-0x1111'].map(
        (t: any) => t.address,
      ),
    ).toEqual(['0X3', '0x8', '0x2']);
    expect(found[Store.recentlySentAddresses]['chain-0x1111']).toEqual({
      addresses: ['0x9', '0x6', '0x7'],
    });
    const { activity: list } = found[Store.activityState][`${ME}-chain-0x1111`];
    expect(list.map((a: any) => [a.transactionHash, a.status])).toEqual([
      ['0x20', undefined],
      ['0x12', 'success'],
      ['0x11', undefined],
    ]);
  });

  it('keeps apart a symbol that looks like a name of now', async () => {
    await clearStored();
    await save({
      [Store.customNetworksState]: {
        'custom-networks-info': {
          customEvmNetworks: [
            network('custom-chain-0x2222', '0x1111'),
            network('custom-0x2222', '0x3333'),
            network('custom-B', '0x2222'),
          ],
        },
      },
      [Store.tokensState]: {
        'custom-tokens': {
          'custom-chain-0x2222': [token('0x1')],
          'custom-0x2222': [token('0x3')],
          'custom-B': [token('0x2')],
        },
      },
    });
    await convert();
    expect((await everything())[Store.tokensState]['custom-tokens']).toEqual({
      'chain-0x1111': [token('0x1')],
      'chain-0x3333': [token('0x3')],
      'chain-0x2222': [token('0x2')],
    });
  });

  it('leaves a network without a chain ID as it is', async () => {
    const broken = network('custom-ETH', 'nonsense');
    await save({
      [Store.customNetworksState]: {
        'custom-networks-info': {
          customEvmNetworks: [broken, network('custom-ETH', '0x1111')],
        },
      },
    });
    await convert();
    const { customEvmNetworks } = (await everything())[
      Store.customNetworksState
    ]['custom-networks-info'];
    expect(customEvmNetworks).toEqual([
      broken,
      { ...network('custom-ETH', '0x1111'), name: 'chain-0x1111' },
    ]);
  });
});

describe('the stores', () => {
  /** a new context, which hasn't converted anything yet */
  const open = async () => {
    vi.resetModules();
    const [networks, tokens, domains, custom] = await Promise.all([
      import('@/libs/utils/networks'),
      import('@/libs/tokens-state'),
      import('@/libs/domain-state'),
      import('@/libs/custom-networks-state'),
    ]);
    return {
      ...networks,
      tokens: new tokens.TokensState(),
      domains: new domains.default(),
      custom: new custom.default(),
    };
  };

  // loading all networks takes a while
  it('are only read after the conversion', { timeout: 60_000 }, async () => {
    const wallet = await open();
    const [selected, tokens, all] = await Promise.all([
      wallet.domains.getSelectedNetWork(SITE),
      wallet.tokens.getTokensByNetwork('chain-0x1111' as any),
      wallet.getAllNetworks(),
    ]);
    expect(selected).toBe('chain-0x1111');
    expect(tokens).toHaveLength(2);
    expect(await wallet.getNetworkByName(selected!)).toMatchObject({
      chainID: '0x1111',
    });
    const names = all.map(({ name }) => name as string);
    expect(names.filter(name => name.startsWith('chain-'))).toEqual([
      'chain-0x1111',
      'chain-0x2222',
      'chain-0xa0b',
    ]);
    expect(await everything()).toEqual(after);
  });

  it(
    'work on when it fails, except for the list of networks',
    { timeout: 60_000 },
    async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const wallet = await open();
      const full = vi
        .spyOn(MemoryStorage.prototype, 'set')
        .mockRejectedValue(new Error('disk full'));
      expect(
        await wallet.domains.getSelectedNetWork('https://matic.example'),
      ).toBe('MATIC');
      const names = (await wallet.getAllNetworks()).map(n => n.name as string);
      expect(names).toContain('chain-0x1111');
      await expect(wallet.custom.deleteEVMNetwork('0x1111')).rejects.toThrow(
        'disk full',
      );
      full.mockRestore();
      // the next use tries again
      expect(await wallet.domains.getSelectedNetWork(SITE)).toBe(
        'chain-0x1111',
      );
      expect(await everything()).toEqual(after);
      await wallet.custom.deleteEVMNetwork('0x1111');
      expect(await wallet.custom.getAllCustomEVMNetworks()).toHaveLength(3);
    },
  );
});
