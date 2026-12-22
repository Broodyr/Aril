import { describe, it, expect, vi, beforeEach } from 'vitest';
import { EnkryptAccount } from '@enkryptcom/types';
import { BaseNetwork } from '@/types/base-network';
import { ProviderName } from '@/types/provider';
import { switchSiteAccount } from './switch-site-account';

const { approved, sent } = vi.hoisted(() => ({
  approved: {} as Record<string, string[]>,
  sent: [] as any[],
}));
const accountsState = vi.hoisted(() => (provider: string) => ({
  default: class {
    // Bitcoin's approvals are per network
    key = (domain: string, network: string) =>
      provider + domain + (provider === 'bitcoin' ? ` ${network}` : '');
    isConnected = async (domain: string, network: string) =>
      !!approved[this.key(domain, network)];
    addApprovedAddress = async (
      address: string,
      domain: string,
      network: string,
    ) => {
      (approved[this.key(domain, network)] ??= []).unshift(address);
    };
  },
}));
vi.mock('@/providers/ethereum/libs/accounts-state', () =>
  accountsState('ethereum'),
);
vi.mock('@/providers/bitcoin/libs/accounts-state', () =>
  accountsState('bitcoin'),
);
vi.mock('@/providers/solana/libs/accounts-state', () =>
  accountsState('solana'),
);
vi.mock('@/libs/domain-state', () => ({
  default: class {
    getCurrentTabInfo = async () => ({ domain: '.site', tabId: 7 });
  },
}));
vi.mock('@/libs/messenger/extension', () => ({
  sendToBackgroundFromAction: async (message: any) => sent.push(message),
}));

const switchOn = (provider: ProviderName) =>
  switchSiteAccount(
    {
      provider,
      name: 'net',
      displayAddress: (address: string) => `shown-${address}`,
    } as unknown as BaseNetwork,
    { address: 'new' } as EnkryptAccount,
  );

beforeEach(() => {
  Object.keys(approved).forEach(key => delete approved[key]);
  sent.length = 0;
});

describe('Switching accounts with a site open', () => {
  const providers = [
    ProviderName.ethereum,
    ProviderName.bitcoin,
    ProviderName.solana,
  ];

  it.each(providers)('gives a connected %s site the account', async name => {
    const key =
      name === ProviderName.bitcoin ? 'bitcoin.site net' : `${name}.site`;
    approved[key] = ['old'];
    await switchOn(name);
    expect(approved[key]).toEqual(['new', 'old']);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ provider: name, tabId: 7 });
    expect(JSON.parse(sent[0].message).params).toEqual([
      { method: 'changeAddress', params: ['shown-new'] },
    ]);
  });

  it('tells a site connected on another Bitcoin-family network nothing', async () => {
    approved['bitcoin.site other'] = ['old'];
    await switchOn(ProviderName.bitcoin);
    expect(approved).toEqual({ 'bitcoin.site other': ['old'] });
    expect(sent).toEqual([]);
  });

  it.each([...providers, ProviderName.polkadot])(
    'tells a site not connected on %s nothing',
    async name => {
      const other = name === providers[0] ? providers[1] : providers[0];
      approved[`${other}.site`] = ['old'];
      await switchOn(name);
      expect(approved).toEqual({ [`${other}.site`]: ['old'] });
      expect(sent).toEqual([]);
    },
  );
});
