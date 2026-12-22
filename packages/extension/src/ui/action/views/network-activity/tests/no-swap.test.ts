import { describe, it, expect, vi } from 'vitest';
import { createApp, h } from 'vue';
import { NetworkNames } from '@enkryptcom/types';
import { Activity, ActivityStatus, ActivityType } from '@/types/activity';
import { ProviderName } from '@/types/provider';
import NetworkActivity from '../index.vue';

const { Swap } = vi.hoisted(() => ({
  Swap: vi.fn(
    class {
      initPromise = Promise.resolve();
      getStatus = async () => null;
    },
  ),
}));
vi.mock('webextension-polyfill', () => ({ default: {} }));
vi.mock('@enkryptcom/swap', () => ({
  default: Swap,
  WalletIdentifier: {},
  TransactionStatus: {},
}));
vi.mock('@/libs/activity-state', () => ({ default: class {} }));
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
    render: (row: any) => h('p', row.activity.transactionHash),
  },
}));

describe('Activity', () => {
  it('lists an old swap without starting the swap engine', async () => {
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
    expect(Swap).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
});
