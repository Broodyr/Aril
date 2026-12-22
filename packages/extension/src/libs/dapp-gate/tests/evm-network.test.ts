// @vitest-environment node
import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  agreeable,
  declined,
  openPage,
  Page,
  Popup,
  reset,
  restartBackground,
  settle,
  state,
  unauthorized,
  wallet,
} from './harness';
import CustomNetworksState from '@/libs/custom-networks-state';
import ActivityState from '@/libs/activity-state';
import DomainState from '@/libs/domain-state';
import NetworksState from '@/libs/networks-state';
import { TokensState } from '@/libs/tokens-state';
import {
  addCustomNetwork,
  getAllNetworks,
  getNetworkByName,
  getProviderNetworkByName,
} from '@/libs/utils/networks';
import type { EvmNetwork } from '@/providers/ethereum/types/evm-network';
import { ProviderName } from '@/types/provider';

const rpc = vi.hoisted(() => ({
  getChainId: vi.fn<() => Promise<number>>(),
}));
vi.mock('web3-eth', () => ({
  default: class {
    getChainId = rpc.getChainId;
  },
}));

let page: Page;
beforeEach(async () => {
  await reset();
  rpc.getChainId.mockReset().mockResolvedValue(0x9999);
  page = await openPage('https://dapp.example/');
}, 60_000);

const ask = (method: string, params?: any[], p = page) =>
  settle(p.ethereum.request({ method, params }));
const connect = (p = page) => ask('eth_requestAccounts', undefined, p);
const switchTo = (chainId: string, p = page) =>
  ask('wallet_switchEthereumChain', [{ chainId }], p);
const add = (chain: object, p = page) =>
  ask('wallet_addEthereumChain', [chain], p);
const chainId = (p = page) => ask('eth_chainId', undefined, p);
const saved = (origin: string) => new DomainState().getSelectedNetWork(origin);

const NEW_CHAIN = {
  chainId: '0x9999',
  chainName: 'New chain',
  nativeCurrency: { name: 'New', symbol: 'NEW', decimals: 18 },
  rpcUrls: ['https://rpc.example'],
};
const addPopups = () =>
  state.popups.filter((p: Popup) => p.path === 'wallet-add-ethereum-network');
/** Saves the network the way the popup does. */
const approveAdding = async (popup: Popup) => {
  if (popup.path === 'wallet-add-ethereum-network')
    await addCustomNetwork(JSON.parse(popup.params[0]));
  return agreeable(popup);
};

describe('switching network without a popup', () => {
  it('is refused for a site that isn’t connected', async () => {
    expect(await switchTo('0x89')).toMatchObject(unauthorized);
    expect(await add({ chainId: '0x89' })).toMatchObject(unauthorized);
    expect(await switchTo('0x7777')).toMatchObject(unauthorized);
    expect(await chainId()).toBe('0x1');
    expect(state.popups).toEqual([]);
  });

  it('works for a connected one, and is saved for that site', async () => {
    await connect();
    const changed = vi.fn();
    page.ethereum.on('chainChanged', changed);
    expect(await switchTo('0x89')).toBeNull();
    expect(await chainId()).toBe('0x89');
    expect(changed.mock.calls).toEqual([['0x89']]);
    expect(await saved('https://dapp.example')).toBe('MATIC');
    expect(await saved('https://in-front.example')).toBeNull();
    // the next popup is about the new network
    await ask('personal_sign', ['0x00', wallet.evmDapp.address]);
    expect(state.popups.at(-1).params.at(-1)).toBe('MATIC');
  });

  it('finds the network however the chain ID is written', async () => {
    await connect();
    for (const id of ['0xab5', '0xAB5', '0x0ab5']) {
      expect(await switchTo(id)).toBeNull();
      expect(await chainId()).toBe('0xab5');
    }
  });

  it('answers 4902 for a network the wallet doesn’t have', async () => {
    await connect();
    for (const id of ['0x7777', 'nonsense'])
      expect(await switchTo(id)).toMatchObject({ code: 4902 });
  });

  it('doesn’t reach the next site in the tab', async () => {
    await connect();
    await switchTo('0x89');
    const next = await openPage('https://next.example/', page.tabId);
    expect(await chainId(next)).toBe('0x1');
    const back = await openPage('https://dapp.example/', page.tabId);
    expect(await chainId(back)).toBe('0x89');
  });

  it('counts for requests that come in at the same time', async () => {
    await new DomainState().setSelectedNetwork(
      'MATIC',
      'https://saved.example',
    );
    const fresh = await openPage('https://saved.example/');
    expect(
      await Promise.all(
        [1, 2, 3].map(() => settle(fresh.send('ethereum', 'eth_chainId'))),
      ),
    ).toEqual(['0x89', '0x89', '0x89']);
  });
});

describe('adding a network', () => {
  it('asks, adds it and switches to it', async () => {
    state.answer = approveAdding as any;
    expect(await add(NEW_CHAIN)).toBeNull();
    expect(await chainId()).toBe('0x9999');
    expect(await saved('https://dapp.example')).toBe('chain-0x9999');
    expect(JSON.parse(addPopups()[0].params[0])).toMatchObject({
      name_long: 'New chain',
      chainID: '0x9999',
      node: 'https://rpc.example',
    });
  });

  it.each([
    ['Ethereum itself', 1],
    ['another network', 0x7777],
  ])('is refused when its server is really %s', async (_name, id) => {
    state.answer = approveAdding as any;
    rpc.getChainId.mockResolvedValue(id);
    expect(await add(NEW_CHAIN)).toMatchObject({
      code: -32602,
      message: expect.stringContaining(`${id}`),
    });
    expect(state.popups).toEqual([]);
    expect(await new CustomNetworksState().getAllCustomEVMNetworks()).toEqual(
      [],
    );
    expect(await chainId()).toBe('0x1');
  });

  it('never saves or uses one with a built-in network’s chain ID', async () => {
    const fake = (chainID: string) =>
      ({ name_long: 'Test', chainID, node: 'https://x' }) as any;
    const networks = new CustomNetworksState();
    for (const id of ['0x1', '0x01', '0xAB5'])
      await expect(addCustomNetwork(fake(id))).rejects.toThrow('already has');
    expect(await networks.getAllCustomEVMNetworks()).toEqual([]);
    // one that was saved before this was checked
    await networks.addCustomNetwork(fake('0x1'));
    await networks.addCustomNetwork(fake('0x9999'));
    const names = (await getAllNetworks()).map(({ name }) => name as string);
    expect(names).toContain('chain-0x9999');
    expect(names).not.toContain('chain-0x1');
    expect(await getNetworkByName('chain-0x1')).toBeUndefined();
    expect(
      await getProviderNetworkByName(ProviderName.ethereum, 'chain-0x1'),
    ).toBeUndefined();
  });

  // M23
  it('keeps two with the same symbol apart', async () => {
    state.answer = approveAdding as any;
    const second = await openPage('https://second.example/');
    await connect();
    await connect(second);
    expect(await add(NEW_CHAIN)).toBeNull();
    rpc.getChainId.mockResolvedValue(0x8888);
    const twin = {
      ...NEW_CHAIN,
      chainId: '0x8888',
      chainName: 'Its twin',
      rpcUrls: ['https://twin.example'],
    };
    expect(await add(twin, second)).toBeNull();

    // each site is on its own, also after a restart
    await restartBackground();
    const pages = [
      { p: await openPage('https://dapp.example/'), id: '0x9999' },
      { p: await openPage('https://second.example/'), id: '0x8888' },
    ];
    const { from, to } = {
      from: wallet.evmDapp.address,
      to: wallet.evm.address,
    };
    for (const { p, id } of pages) {
      expect(await chainId(p)).toBe(id);
      // what a popup shows, asks the node and signs with is one network
      await ask('eth_sendTransaction', [{ from, to, value: '0x1' }], p);
      const [tx, , name] = state.popups.at(-1).params;
      expect(tx.chainId).toBe(id);
      const network = (await getNetworkByName(name)) as EvmNetwork;
      expect(network.chainID).toBe(id);
      expect(network.node).toBe(
        id === '0x8888' ? 'https://twin.example' : 'https://rpc.example',
      );
      await ask('personal_sign', ['0x00', from], p);
      expect(state.popups.at(-1).params.at(-1)).toBe(name);
    }

    // so is what is stored about them
    const [one, two] = ['chain-0x9999', 'chain-0x8888'] as any[];
    const token: any = {
      type: 'ERC20',
      name: 'T',
      address: `0x${'1'.repeat(40)}`,
    };
    await new TokensState().addErc20Token(one, token);
    expect(await new TokensState().getTokensByNetwork(two)).toEqual([]);
    const activity = { transactionHash: '0x1', timestamp: 1 } as any;
    await new ActivityState().addActivities([activity], {
      address: from,
      network: one,
    });
    const activities = (network: any) =>
      new ActivityState().getAllActivities({ address: from, network });
    expect(await activities(one)).toHaveLength(1);
    expect(await activities(two)).toEqual([]);
    expect(await new NetworksState().getPinnedNetworkNames()).toEqual([
      one,
      two,
    ]);

    // deleting one, however its chain ID is written, leaves the other
    await new CustomNetworksState().deleteEVMNetwork('0x09999');
    expect(await getNetworkByName(one)).toBeUndefined();
    expect(await getNetworkByName(two)).toBeTruthy();
    expect(await switchTo('0x8888', pages[0].p)).toBeNull();
  });

  it('gives sites a chain ID without padding, however it was saved', async () => {
    const page = await openPage('https://padded.example/');
    await connect(page);
    await new CustomNetworksState().addCustomNetwork({
      name_long: 'Padded',
      chainID: '0x0ABCDEF',
      node: 'https://rpc.example',
      currencyName: 'PAD',
      currencyNameLong: 'Padded',
    });
    expect(await switchTo('0xabcdef', page)).toBeNull();
    expect(await chainId(page)).toBe('0xabcdef');
    expect(await saved('https://padded.example')).toBe('chain-0xabcdef');
  });

  it('answers when repeated', async () => {
    state.answer = approveAdding as any;
    await connect();
    for (let i = 0; i < 3; i++) expect(await add(NEW_CHAIN)).toBeNull();
    expect(addPopups()).toHaveLength(1);
    for (let i = 0; i < 2; i++)
      expect(await add({ chainId: '0x89' })).toBeNull();
    expect(await chainId()).toBe('0x89');
  });

  it('answers 4001 when declined', async () => {
    state.answer = async () => declined;
    expect(await add(NEW_CHAIN)).toMatchObject({ code: 4001 });
    expect(await chainId()).toBe('0x1');
  });

  it.each([
    ['nativeCurrency', undefined],
    ['nativeCurrency', { name: 'New' }],
    ['rpcUrls', undefined],
    ['rpcUrls', []],
    ['chainName', undefined],
  ])('answers when %s is %j', async (key, value) => {
    expect(await add({ ...NEW_CHAIN, [key]: value })).toMatchObject({
      code: -32602,
      message: expect.stringContaining(key),
    });
    expect(state.popups).toEqual([]);
  });

  it('answers when the network’s node doesn’t', async () => {
    rpc.getChainId.mockRejectedValueOnce(new Error('refused'));
    const message = expect.stringContaining('RPC not responding');
    expect(await add(NEW_CHAIN)).toMatchObject({ message });
    vi.useFakeTimers();
    try {
      rpc.getChainId.mockReturnValueOnce(new Promise(() => {}));
      const answer = page.ethereum
        .request({ method: 'wallet_addEthereumChain', params: [NEW_CHAIN] })
        .catch(e => e);
      await vi.advanceTimersByTimeAsync(20_000);
      expect(await answer).toMatchObject({ message });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('while the node is down', () => {
  beforeEach(() => {
    state.node = 'down';
  });

  it('a site can still connect, sign and switch away', async () => {
    expect(await connect()).toEqual([wallet.evmDapp.address]);
    expect(await ask('personal_sign', ['0x00', wallet.evmDapp.address])).toBe(
      'approved',
    );
    expect(await switchTo('0x89')).toBeNull();
    expect(await chainId()).toBe('0x89');
  });

  it('a node call gets an error in the end', async () => {
    const inRealTime = setTimeout;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      let answer: unknown;
      page.ethereum
        .request({ method: 'eth_blockNumber' })
        .catch(e => (answer = e));
      for (let second = 0; second < 300 && !answer; second++) {
        await vi.advanceTimersByTimeAsync(1000);
        await new Promise(resolve => inRealTime(resolve, 2)); // for storage
      }
      expect(answer).toMatchObject({ code: -32603 });
    } finally {
      vi.useRealTimers();
    }
  });
});
