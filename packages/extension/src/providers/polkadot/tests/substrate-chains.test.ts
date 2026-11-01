// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import { toBN } from 'web3-utils';
import { allNetworks } from '@polkadot/networks';
import { stringToHex } from '@polkadot/util';
import networks from '../networks';
import {
  getChainExistentialDeposit,
  getOrmlSpendable,
} from '../libs/transferable';
import bifrostAssetHandler from '../networks/bifrost/libs/assetinfo-orml';
import acalaAssetHandler from '../networks/acala/libs/assetinfo-orml';
import { BifrostOrmlAsset } from '../networks/bifrost/types/bifrost-orml-asset';
import historyActivity, {
  parseExtrinsicStatus,
  parseHistory,
  toActivity,
  uniqueTransfers,
} from '../libs/activity-handlers/providers/nova';
import { HistoryEndpoints } from '../libs/activity-handlers/providers/nova/configs';
import API from '../libs/api';
import { NetworkNames } from '@enkryptcom/types';
import { ActivityStatus } from '@/types/activity';

const { connect } = vi.hoisted(() => ({ connect: { impl: null as any } }));
vi.mock('@polkadot/api', async importOriginal => {
  const actual = await importOriginal<any>();
  class FakeProvider {
    disconnect = vi.fn(() => Promise.resolve());
    constructor() {
      connect.impl.provider = this;
    }
  }
  return {
    ...actual,
    WsProvider: FakeProvider,
    ApiPromise: { create: () => connect.impl.create() },
  };
});

const ALICE = '15oF4uVJwmo4TdGW7VfQxNLavjCXviqxT9S1MgbjMNHr6Sp5';
const BOB = '14E5nqKAp3oAJcmzgZhUD2RcptBeUBScxKHgJKU4HPNcKVf3';

describe('Substrate network configs', () => {
  it('every address format is the one the SS58 registry gives the chain', () => {
    // Acala had 12 (Polymesh's), so its addresses were in the wrong format.
    const registered: Record<string, string> = {
      acala: 'acala',
      karura: 'karura',
      polkadot: 'polkadot',
      kusama: 'kusama',
      westend: 'substrate',
      astar: 'astar',
      bifrost: 'bifrost',
      bifrostKusama: 'bifrost',
      unique: 'unique_mainnet',
      pendulum: 'pendulum',
      vara: 'vara',
      assetHubDOT: 'polkadot',
      assetHubKSM: 'kusama',
    };
    Object.entries(networks).forEach(([key, network]) => {
      const entry = allNetworks.find(n => n.network === registered[key]);
      expect(network.prefix, key).toBe(entry?.prefix);
    });
  });

  it('existential deposits match the chains (read live on 2026-11-01)', () => {
    const live: Record<string, string> = {
      acala: '100000000000',
      karura: '100000000000',
      polkadot: '10000000000',
      kusama: '333333333',
      westend: '10000000000',
      astar: '1000000',
      bifrost: '10000000000',
      bifrostKusama: '10000000000',
      unique: '0',
      pendulum: '1000000000',
      vara: '1000000000000',
      assetHubDOT: '100000000',
      assetHubKSM: '3333333',
    };
    Object.entries(networks).forEach(([key, network]) => {
      expect(network.existentialDeposit!.toString(), key).toBe(live[key]);
    });
  });

  it('uses nodes and explorers that still answer', () => {
    expect(networks.bifrost.node).toBe(
      'wss://eu.bifrost-polkadot-rpc.liebi.com/ws',
    );
    expect(networks.westend.node).toBe('wss://westend-rpc.polkadot.io');
    expect(networks.westend.blockExplorerAddr).toContain('/account/');
    Object.values(networks).forEach(network => {
      expect(network.blockExplorerTX).not.toContain('polkaholic');
    });
    ['acala', 'karura', 'bifrostKusama', 'unique'].forEach(key => {
      expect(
        networks[key as keyof typeof networks].blockExplorerTX,
      ).not.toContain('subscan');
    });
  });
});

describe('Live existential deposit', () => {
  it('prefers the chain, falls back to the config', () => {
    const api = { consts: { balances: { existentialDeposit: toBN(7) } } };
    expect(getChainExistentialDeposit(api, toBN(9)).toString()).toBe('7');
    expect(getChainExistentialDeposit({}, toBN(9)).toString()).toBe('9');
    // Unique's is a real 0, not a missing value.
    const zero = { consts: { balances: { existentialDeposit: toBN(0) } } };
    expect(getChainExistentialDeposit(zero, toBN(9)).toString()).toBe('0');
  });
});

describe('ORML spendable', () => {
  it('is free minus its locks', () => {
    expect(getOrmlSpendable({ free: toBN(100) })).toBe('100');
    expect(getOrmlSpendable({ free: toBN(100), frozen: toBN(30) })).toBe('70');
    expect(getOrmlSpendable({ free: toBN(10), frozen: toBN(30) })).toBe('0');
  });
});

const entry = (currencyId: any, symbol: string, decimals: number) => [
  { args: [{ toJSON: () => currencyId }] },
  {
    toJSON: () => ({
      name: stringToHex(`${symbol} name`),
      symbol: stringToHex(symbol),
      decimals,
      minimalBalance: 1000,
    }),
  },
];

describe('Bifrost tokens', () => {
  const fakeNetwork = (balances: any[]) => {
    const multi = vi.fn(() => Promise.resolve(balances));
    const api = {
      query: {
        assetRegistry: {
          assetMetadatas: { entries: () => Promise.resolve([]) },
          currencyMetadatas: {
            entries: () =>
              Promise.resolve([
                entry({ native: 'BNC' }, 'BNC', 12),
                entry({ vToken2: 0 }, 'vDOT', 10),
                entry({ vsBond2: [0, 3363, 16, 23] }, 'vsBOND', 10),
              ]),
          },
        },
        system: {
          account: () =>
            Promise.resolve({ data: { free: { toString: () => '5' } } }),
        },
        tokens: { accounts: { multi } },
      },
    };
    return {
      multi,
      network: {
        api: () => Promise.resolve({ api }),
        currencyName: 'BNC',
        currencyNameLong: 'Kusama Bifrost',
        name: NetworkNames.BifrostKusama,
        decimals: 12,
        icon: 'icon',
      } as any,
    };
  };

  it('lists currencyMetadatas, without BNC itself, in the chain own ids', async () => {
    const { network, multi } = fakeNetwork([
      { free: toBN(40), frozen: toBN(15) },
      { free: toBN(0), frozen: toBN(0) },
    ]);
    const [native, vdot, bond] = (await bifrostAssetHandler(
      network,
      ALICE,
    )) as BifrostOrmlAsset[];
    // Not "BNCKusama", the network's internal name.
    expect(native.symbol).toBe('BNC');
    expect(vdot.symbol).toBe('vDOT');
    expect(vdot.balance).toBe('40');
    expect(vdot.spendable).toBe('25');
    expect(multi).toHaveBeenCalledWith([
      [ALICE, { vToken2: 0 }],
      [ALICE, { vsBond2: [0, 3363, 16, 23] }],
    ]);
    expect(bond.balance).toBe('0');
  });

  it('sends with tokens.transfer: Bifrost has no currencies pallet', async () => {
    const transfer = vi.fn(() => 'tx');
    const token = new BifrostOrmlAsset({
      name: 'vDOT',
      symbol: 'vDOT',
      decimals: 10,
      icon: '',
      assetType: 'vToken2',
      lookupValue: 0,
    });
    const api = { tx: { tokens: { transfer } } } as any;
    expect(await token.send(api, BOB, '5')).toBe('tx');
    expect(transfer).toHaveBeenCalledWith(BOB, { vToken2: 0 }, '5');
  });
});

describe('Acala tokens', () => {
  it('records locks, and names the native token by its symbol', async () => {
    const api = {
      query: {
        assetRegistry: {
          assetMetadatas: {
            entries: () =>
              Promise.resolve([
                [
                  { toHuman: () => [{ NativeAssetId: { Token: 'AUSD' } }] },
                  {
                    toJSON: () => ({
                      name: stringToHex('aUSD SEED'),
                      symbol: stringToHex('aSEED'),
                      decimals: 12,
                      minimalBalance: 100,
                    }),
                  },
                ],
              ]),
          },
        },
        system: {
          account: () =>
            Promise.resolve({ data: { free: { toString: () => '5' } } }),
        },
        tokens: {
          accounts: {
            multi: () => Promise.resolve([{ free: toBN(9), frozen: toBN(4) }]),
          },
        },
      },
    };
    const [native, token] = (await acalaAssetHandler(
      {
        api: () => Promise.resolve({ api }),
        currencyName: 'ACA',
        currencyNameLong: 'Acala',
        name: NetworkNames.Acala,
        decimals: 12,
        icon: '',
      } as any,
      ALICE,
    )) as any[];
    expect(native.symbol).toBe('ACA');
    expect(token.balance).toBe('9');
    expect(token.spendable).toBe('5');
  });
});

const element = (over: any = {}) => ({
  id: '1-2-from',
  blockNumber: 5,
  extrinsicHash: '0xaa',
  timestamp: '1793505144',
  transfer: {
    from: ALICE,
    to: BOB,
    amount: '12',
    fee: '1',
    success: true,
    eventIdx: 3,
  },
  assetTransfer: null,
  extrinsic: null,
  ...over,
});
const TOKEN = {
  decimals: 10,
  icon: '',
  name: 'DOT',
  symbol: 'DOT',
  price: '1',
};

describe('Substrate activity', () => {
  it('an error answer is an error, not an empty list', () => {
    expect(() =>
      parseHistory({ message: 'API key required', code: 403 }),
    ).toThrow(/API key required/);
    expect(() => parseHistory({ errors: [{ message: 'boom' }] })).toThrow(
      /boom/,
    );
    expect(() => parseHistory(null)).toThrow();
    expect(parseHistory({ data: { historyElements: { nodes: [] } } })).toEqual(
      [],
    );
  });

  it('a network without a source says so', async () => {
    expect(HistoryEndpoints[NetworkNames.Acala]).toBeUndefined();
    await expect(
      historyActivity(
        { name: NetworkNames.Acala, name_long: 'Acala' } as any,
        ALICE,
      ),
    ).rejects.toThrow(/No history source for Acala/);
  });

  it('every indexer address format is set where it differs', () => {
    // The Bifrost indexer stores generic Polkadot-format addresses.
    expect(HistoryEndpoints[NetworkNames.Bifrost]?.prefix).toBe(0);
    expect(HistoryEndpoints[NetworkNames.Vara]?.prefix).toBeUndefined();
  });

  it('maps a transfer, in the network address format', () => {
    const network = { name: NetworkNames.Kusama, prefix: 2 };
    const out = toActivity(element() as any, ALICE, network, TOKEN);
    expect(out.isIncoming).toBe(false);
    expect(out.from.startsWith('1')).toBe(false);
    expect(out.status).toBe(ActivityStatus.success);
    expect(out.value).toBe('0xc');
    expect(out.timestamp).toBe(1793505144000);
    const incoming = toActivity(element() as any, BOB, network, TOKEN);
    expect(incoming.isIncoming).toBe(true);
  });

  it('a failed transfer shows as failed', () => {
    const failed = element({
      transfer: { ...element().transfer, success: false },
    });
    expect(
      toActivity(failed as any, ALICE, { name: 'x', prefix: 0 }, TOKEN).status,
    ).toBe(ActivityStatus.failed);
  });

  it('one row for a self-send; other events of an extrinsic stay', () => {
    const rows = uniqueTransfers([
      element({ id: '1-3-from' }),
      element({ id: '1-3-to' }),
      element({
        id: '1-4-from',
        transfer: { ...element().transfer, eventIdx: 4 },
      }),
      element({ transfer: null, id: 'reward' }),
      element({ extrinsicHash: null, id: 'xcm-to' }),
    ] as any);
    expect(rows.map(r => r.id)).toEqual(['1-3-from', '1-4-from', 'xcm-to']);
  });

  it('reads the status of a sent extrinsic', () => {
    const wrap = (nodes: any[]) => ({ data: { historyElements: { nodes } } });
    expect(parseExtrinsicStatus(wrap([]), '0xaa')).toBeNull();
    expect(parseExtrinsicStatus(wrap([element()]), '0xaa')).toMatchObject({
      success: true,
      pending: false,
      block_num: 5,
    });
    // A failed call may be indexed as an extrinsic only.
    expect(
      parseExtrinsicStatus(
        wrap([
          element({
            transfer: null,
            extrinsic: { success: false, module: 'balances', call: 'x' },
          }),
        ]),
        '0xaa',
      ),
    ).toMatchObject({ success: false, pending: false });
  });
});

describe('Connecting to a node', () => {
  const init = () =>
    new API('wss://node', { name: NetworkNames.Polkadot, decimals: 10 }).init();

  it('a refused connection rejects and stops the retries', async () => {
    connect.impl = { create: () => Promise.reject(new Error('refused')) };
    await expect(init()).rejects.toThrow('refused');
    expect(connect.impl.provider.disconnect).toHaveBeenCalled();
  });

  it('a node that never answers times out', async () => {
    vi.useFakeTimers();
    connect.impl = { create: () => new Promise(() => null) };
    const result = init();
    const assertion = expect(result).rejects.toThrow(/No answer from/);
    await vi.advanceTimersByTimeAsync(21_000);
    await assertion;
    expect(connect.impl.provider.disconnect).toHaveBeenCalled();
    vi.useRealTimers();
  });

  it('a working node connects', async () => {
    const live = { marker: true };
    connect.impl = { create: () => Promise.resolve(live) };
    const api = new API('wss://node', {
      name: NetworkNames.Polkadot,
      decimals: 10,
    });
    await api.init();
    expect(api.api).toBe(live);
  });
});
