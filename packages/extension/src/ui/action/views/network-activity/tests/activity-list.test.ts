import { describe, it, expect, vi } from 'vitest';
import { createApp, h } from 'vue';
import { NetworkNames } from '@enkryptcom/types';
import { Activity, ActivityStatus, ActivityType } from '@/types/activity';
import { ProviderName } from '@/types/provider';
import NetworkActivity from '../index.vue';

vi.mock('webextension-polyfill', () => ({ default: {} }));
const { updated } = vi.hoisted(() => ({ updated: [] as any[] }));
vi.mock('@/libs/activity-state', async original => ({
  ...((await original()) as any),
  default: class {
    updateActivity = async (activity: any) => updated.push(activity);
  },
}));
vi.mock('@/libs/recently-sent-addresses', () => ({
  default: class {
    getRecentlySentAddresses = async () => [];
  },
}));
vi.mock('@action/composables/account-info', () => ({ default: () => ({}) }));
vi.mock('../components/network-activity-total.vue', () => ({
  default: { render: () => null },
}));
vi.mock('../components/network-activity-action.vue', () => ({
  default: { render: () => null },
}));
vi.mock('../components/network-activity-transaction.vue', () => ({
  default: {
    props: ['activity'],
    render: ({ activity }: any) =>
      h('p', [activity.transactionHash, activity.status, activity.replaced]),
  },
}));

describe('Activity', () => {
  it('a Bitcoin send whose replacement went through reads "Replaced"', async () => {
    const entry = (
      transactionHash: string,
      status: ActivityStatus,
      replaces?: string[],
    ) =>
      ({
        transactionHash,
        status,
        replaces,
        type: ActivityType.transaction,
        isIncoming: true,
        from: 'a',
        to: 'b',
      }) as Activity;
    const account = { address: '0x01', name: 'Account' };
    const page = document.createElement('div');
    const app = createApp(NetworkActivity, {
      network: {
        name: NetworkNames.Bitcoin,
        provider: ProviderName.bitcoin,
        currencyName: 'BTC',
        displayAddress: (address: string) => address,
        api: async () => ({ getTransactionStatus: async () => null }),
        getAllActivity: async () => [
          entry('original', ActivityStatus.pending),
          entry('faster', ActivityStatus.success, ['original']),
          entry('another', ActivityStatus.pending),
        ],
      },
      accountInfo: {
        selectedAccount: account,
        activeAccounts: [account],
        inactiveAccounts: [],
        activeBalances: ['0'],
      },
    });
    app.mount(page);
    await vi.waitFor(() =>
      expect(updated).toMatchObject([
        { transactionHash: 'original', status: 'dropped', replaced: true },
      ]),
    );
    app.unmount();
  });

  it('lists an old swap without asking anyone about it', async () => {
    const fetch = vi.fn(async () => new Response('{}'));
    vi.stubGlobal('fetch', fetch);
    const account = { address: '0x01', name: 'Account' };
    const network = {
      name: NetworkNames.Ethereum,
      provider: ProviderName.ethereum,
      currencyName: 'ETH',
      displayAddress: (address: string) => address,
      api: async () => ({ web3: {} }),
      getAllActivity: async () => [
        {
          transactionHash: '0xswap',
          type: ActivityType.swap,
          status: ActivityStatus.pending,
        } as Activity,
      ],
    };
    const page = document.createElement('div');
    const app = createApp(NetworkActivity, {
      network,
      accountInfo: {
        selectedAccount: account,
        activeAccounts: [account],
        inactiveAccounts: [],
        activeBalances: ['0'],
      },
    });
    app.mount(page);
    await vi.waitFor(() => expect(page.textContent).toContain('0xswap'));
    app.unmount();
    expect(fetch).not.toHaveBeenCalled();
  });
});
