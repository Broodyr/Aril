// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
import { NetworkNames } from '@enkryptcom/types';
import { clearStored } from '@/libs/common/tests/memory-browser-storage';
import DomainState from '@/libs/domain-state';
import BitcoinState from '@/providers/bitcoin/libs/accounts-state';
import EthereumState from '@/providers/ethereum/libs/accounts-state';
import PolkadotState from '@/providers/polkadot/libs/accounts-state';
import SolanaState from '@/providers/solana/libs/accounts-state';
import { forgetApprovalsByHost } from '../old-approvals';

vi.mock('webextension-polyfill', () => ({ default: {} }));
vi.mock(
  '@/libs/common/browser-storage',
  () => import('@/libs/common/tests/memory-browser-storage'),
);
beforeEach(clearStored);

const ADDRESS = `0x${'11'.repeat(20)}`;

it('approvals and networks kept by host name are forgotten, others stay', async () => {
  const sites = ['dapp.example', 'https://dapp.example'];
  const connect = [
    (site: string) => new EthereumState().addApprovedAddress(ADDRESS, site),
    (site: string) => new SolanaState().addApprovedAddress(ADDRESS, site),
    (site: string) => new PolkadotState().addApprovedDomain(site),
    (site: string) =>
      new BitcoinState().addApprovedAddress(ADDRESS, site, 'Bitcoin'),
  ];
  for (const site of sites) for (const add of connect) await add(site);
  const domains = new DomainState();
  for (const site of [...sites, ''])
    await domains.setSelectedNetwork(NetworkNames.Matic, site);

  // on every start, so more than once
  for (let i = 0; i < 2; i++) await forgetApprovalsByHost();

  for (const State of [EthereumState, SolanaState, PolkadotState, BitcoinState])
    expect(Object.keys(await new State().getAllStates())).toEqual([sites[1]]);
  expect(Object.keys(await domains.getAllStates())).toEqual([sites[1], '']);
});
