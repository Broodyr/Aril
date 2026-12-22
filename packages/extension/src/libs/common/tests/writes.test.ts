import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NetworkNames } from '@enkryptcom/types';
import { clearStored } from './memory-browser-storage';
import ActivityState from '@/libs/activity-state';
import CustomNetworksState from '@/libs/custom-networks-state';
import DomainState from '@/libs/domain-state';
import { getExposedKeys, recordExposedKey } from '@/libs/exposed-keys';
import NetworksState from '@/libs/networks-state';
import PersistentEvents from '@/libs/persistent-events';
import RecentlySentAddressesState from '@/libs/recently-sent-addresses';
import SettingsState from '@/libs/settings-state';
import { TokensState } from '@/libs/tokens-state';
import { TokenType } from '@/libs/tokens-state/types';
import BtcAccounts from '@/providers/bitcoin/libs/accounts-state';
import {
  addAssetSplitTx,
  addLocalAssetCoins,
  getLocalAssetCoins,
  isAssetSplitTx,
} from '@/providers/bitcoin/libs/asset-coins';
import { getHeldCoins, setCoinHeld } from '@/providers/bitcoin/libs/coin-holds';
import EvmAccounts from '@/providers/ethereum/libs/accounts-state';
import DotAccounts from '@/providers/polkadot/libs/accounts-state';
import KnownMetadata from '@/providers/polkadot/libs/known-metadata';
import SolAccounts from '@/providers/solana/libs/accounts-state';
import { Activity, ActivityStatus } from '@/types/activity';

vi.mock('webextension-polyfill', () => ({ default: {} }));
vi.mock(
  '@/libs/common/browser-storage',
  () => import('./memory-browser-storage'),
);
vi.mock('@/libs/keyring/public-keyring', () => ({
  default: class {
    getAccounts = async () => [];
  },
}));
vi.mock('@/providers/bitcoin/networks', () => ({ default: {} }));

// Each change is made twice at once, by two instances, as two contexts would.
const site = 'dapp.example';
const other = 'other.example';

beforeEach(clearStored);

describe('Two changes at once are both kept', () => {
  it('for approvals of sites', async () => {
    const [a, b] = ['a', 'b'].map(c => `0x${c.repeat(40)}`);
    await Promise.all([
      new EvmAccounts().addApprovedAddress(a, site),
      new EvmAccounts().addApprovedAddress(b, site),
      new EvmAccounts().addApprovedAddress(a, other),
      new SolAccounts().addApprovedAddress('A', site),
      new SolAccounts().addApprovedAddress('B', other),
      new DotAccounts().addApprovedDomain(site),
      new DotAccounts().addApprovedDomain(other),
      new BtcAccounts().addApprovedAddress('a', site, 'Bitcoin'),
      new BtcAccounts().addApprovedAddress('b', site, 'Litecoin'),
    ]);
    expect((await new EvmAccounts().getApprovedAddresses(site)).sort()).toEqual(
      [a, b],
    );
    expect(await new EvmAccounts().getApprovedAddresses(other)).toEqual([a]);
    expect(await new SolAccounts().getApprovedAddresses(site)).toEqual(['A']);
    expect(await new SolAccounts().getApprovedAddresses(other)).toEqual(['B']);
    expect(await new DotAccounts().isApproved(site)).toBe(true);
    expect(await new DotAccounts().isApproved(other)).toBe(true);
    const btc = new BtcAccounts();
    expect(await btc.getApprovedAddresses(site, 'Bitcoin')).toEqual(['a']);
    expect(await btc.getApprovedAddresses(site, 'Litecoin')).toEqual(['b']);
  });

  it('when a site is disconnected while another connects', async () => {
    const address = `0x${'a'.repeat(40)}`;
    for (const State of [EvmAccounts, SolAccounts]) {
      await new State().addApprovedAddress(address, site);
      await Promise.all([
        new State().deleteState(site),
        new State().addApprovedAddress(address, other),
      ]);
      expect(await new State().isConnected(site)).toBe(false);
      expect(await new State().isConnected(other)).toBe(true);
    }
  });

  it('for tokens', async () => {
    const token = (address: string) => ({
      name: address,
      symbol: address,
      decimals: 18,
      icon: '',
      type: TokenType.ERC20,
      address: address as `0x${string}`,
    });
    const added = await Promise.all([
      new TokensState().addErc20Token(NetworkNames.Ethereum, token('0x1')),
      new TokensState().addErc20Token(NetworkNames.Ethereum, token('0x2')),
      new TokensState().addErc20Token(NetworkNames.Ethereum, token('0x1')),
      new TokensState().addErc20Token(NetworkNames.Base, token('0x3')),
    ]);
    expect(added).toEqual([true, true, false, true]);
    const state = new TokensState();
    const names = async (network: NetworkNames) =>
      (await state.getTokensByNetwork(network)).map(t => t.name);
    expect(await names(NetworkNames.Ethereum)).toEqual(['0x1', '0x2']);
    const removed = await Promise.all([
      new TokensState().removeErc20Token(NetworkNames.Ethereum, '0x1'),
      new TokensState().removeErc20Token(NetworkNames.Base, '0X3'),
      new TokensState().removeErc20Token(NetworkNames.Base, '0x9'),
    ]);
    expect(removed).toEqual([true, true, false]);
    expect(await names(NetworkNames.Ethereum)).toEqual(['0x2']);
    expect(await names(NetworkNames.Base)).toEqual([]);
  });

  it('for added networks', async () => {
    const network = (chainID: string) =>
      ({ name: chainID, chainID }) as unknown as Parameters<
        CustomNetworksState['addCustomNetwork']
      >[0];
    const names = await Promise.all([
      new CustomNetworksState().addCustomNetwork(network('0x1')),
      new CustomNetworksState().addCustomNetwork(network('0x2')),
    ]);
    expect(names).toEqual(['custom-0x1', 'custom-0x2']);
    const state = new CustomNetworksState();
    expect(await state.getAllCustomEVMNetworks()).toHaveLength(2);
    expect(
      await state.addCustomNetwork({
        ...network('0x2'),
        name: 'again',
      }),
    ).toBe('custom-0x2');
    await state.deleteEVMNetwork('0x1');
    expect(await state.getAllCustomEVMNetworks()).toHaveLength(1);
  });

  it('for pinned networks, test networks and their order', async () => {
    const state = new NetworksState();
    await Promise.all(
      ['one', 'two', 'three'].map(name =>
        new NetworksState().setNetworkStatus(name, true),
      ),
    );
    await Promise.all([
      new NetworksState().reorderNetwork(['three', 'one', 'two']),
      new NetworksState().setNetworkStatus('one', false),
      new NetworksState().setNetworkStatus('four', true),
      new NetworksState().setTestnetStatus('test', true),
      new NetworksState().setUsedFeature('networks', 'one'),
    ]);
    expect(await state.getPinnedNetworkNames()).toEqual([
      'three',
      'two',
      'four',
    ]);
    expect(await state.getEnabledTestNetworks()).toEqual(['test']);
    expect((await state.getUsedFeatures()).networks).toEqual(['one']);
  });

  it('for a site’s network and account', async () => {
    await Promise.all([
      new DomainState().setSelectedNetwork('ETH', site),
      new DomainState().setSelectedAddress('0xabc', site),
      new DomainState().setSelectedNetwork('BASE', other),
    ]);
    expect(await new DomainState().getAllStates()).toEqual({
      [site]: { selectedNetwork: 'ETH', selectedAddress: '0xabc' },
      [other]: { selectedNetwork: 'BASE' },
    });
  });

  it('for activity', async () => {
    const options = { address: '0xA', network: NetworkNames.Ethereum };
    const activity = (transactionHash: string, status: ActivityStatus) =>
      ({ transactionHash, status, timestamp: Date.now() }) as Activity;
    const { pending, success } = ActivityStatus;
    await new ActivityState().addActivities(
      [activity('0x1', pending)],
      options,
    );
    await Promise.all([
      new ActivityState().updateActivity(activity('0x1', success), options),
      new ActivityState().addActivities([activity('0x2', pending)], options),
      new ActivityState().addActivities([activity('0x3', pending)], options),
    ]);
    const all = await new ActivityState().getAllActivities(options);
    expect(
      all
        .map(a => [a.transactionHash, a.status])
        .sort((a, b) => (a < b ? -1 : 1)),
    ).toEqual([
      ['0x1', success],
      ['0x2', pending],
      ['0x3', pending],
    ]);
  });

  it('for requests to repeat, addresses paid, settings and metadata', async () => {
    const event = (n: number) => [{ n }, { result: `${n}` }] as any;
    const network = {
      name: NetworkNames.Ethereum,
      displayAddress: (address: string) => address,
    };
    await Promise.all([
      new PersistentEvents().addEvent(1, ...(event(1) as [any, any])),
      new PersistentEvents().addEvent(1, ...(event(2) as [any, any])),
      new PersistentEvents().addEvent(2, ...(event(3) as [any, any])),
      new RecentlySentAddressesState().addRecentlySentAddress(network, '0x1'),
      new RecentlySentAddressesState().addRecentlySentAddress(network, '0x2'),
      new SettingsState().setEnkryptSettings({ installedTimestamp: 5 }),
      new SettingsState().setEnkryptSettings({ randomUserID: 'id' }),
      new KnownMetadata().add('0x1', 1),
      new KnownMetadata().add('0x2', 2),
    ]);
    const events = await new PersistentEvents().getAllEvents();
    expect([events[1].length, events[2].length]).toEqual([2, 1]);
    expect(
      await new RecentlySentAddressesState().getRecentlySentAddresses(
        network.name,
      ),
    ).toHaveLength(2);
    expect(await new SettingsState().getEnkryptSettings()).toMatchObject({
      installedTimestamp: 5,
      randomUserID: 'id',
    });
    expect(await new KnownMetadata().getAll()).toHaveLength(2);
  });

  it('for coins and exposed keys', async () => {
    await Promise.all([
      setCoinHeld('BTC', 'a:0', true),
      setCoinHeld('BTC', 'b:0', true),
      addLocalAssetCoins('BTC', ['c:0']),
      addLocalAssetCoins('BTC', ['d:0']),
      addAssetSplitTx('BTC', 'e'),
      addAssetSplitTx('BTC', 'f'),
      recordExposedKey('one', 'message'),
      recordExposedKey('two', 'message'),
    ]);
    expect(await getHeldCoins('BTC')).toEqual(new Set(['a:0', 'b:0']));
    expect(await getLocalAssetCoins('BTC')).toEqual(new Set(['c:0', 'd:0']));
    expect(await isAssetSplitTx('BTC', 'e')).toBe(true);
    expect(await isAssetSplitTx('BTC', 'f')).toBe(true);
    expect(Object.keys(await getExposedKeys())).toEqual(['one', 'two']);
  });
});
