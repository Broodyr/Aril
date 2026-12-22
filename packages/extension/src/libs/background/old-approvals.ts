import BrowserStorage from '@/libs/common/browser-storage';
import { StorageKeys as Bitcoin } from '@/providers/bitcoin/libs/accounts-state/types';
import { StorageKeys as Ethereum } from '@/providers/ethereum/libs/accounts-state/types';
import { StorageKeys as Polkadot } from '@/providers/polkadot/libs/accounts-state/types';
import { StorageKeys as Solana } from '@/providers/solana/libs/accounts-state/types';
import { StorageKeys as Domain } from '@/libs/domain-state/types';
import { InternalStorageNamespace } from '@/types/provider';

const STORES: [InternalStorageNamespace, string][] = [
  [InternalStorageNamespace.evmAccountsState, Ethereum.accountsState],
  [InternalStorageNamespace.bitcoinAccountsState, Bitcoin.accountsState],
  [InternalStorageNamespace.solanaAccountsState, Solana.accountsState],
  [InternalStorageNamespace.substrateAccountsState, Polkadot.accountsState],
  [InternalStorageNamespace.domainState, Domain.providerInfo],
];

/** What is kept per site used to be kept by host name, which doesn't say
 * whether http or https was meant, nor the port. Nothing reads those entries
 * any more, so they go; those sites ask to connect again. */
export const forgetApprovalsByHost = async (): Promise<void> => {
  await Promise.all(
    STORES.map(([store, key]) =>
      new BrowserStorage(store).update<Record<string, unknown>>(key, sites => {
        const entries = Object.entries(sites ?? {});
        // the wallet's own choices with no site in front are under ''
        const kept = entries.filter(([site]) => !site || site.includes('://'));
        return kept.length === entries.length
          ? undefined
          : Object.fromEntries(kept);
      }),
    ),
  );
  // subscriptions, which pages now keep themselves
  await new BrowserStorage(InternalStorageNamespace.persistentEvents).clear();
};
