import { fromBase } from '@enkryptcom/utils';
import type { EnkryptAccount } from '@enkryptcom/types';
import type { BaseNetwork } from '@/types/base-network';

/**
 * Fork: the balances in the header. They belong to one list of accounts on one
 * network, so an answer to an older question is dropped: it could be another
 * network's, or have been asked before a send.
 */
export const activeBalances = (show: (balances: string[]) => void) => {
  let latest = 0;
  return async (
    network: BaseNetwork,
    accounts: Pick<EnkryptAccount, 'address'>[],
  ): Promise<void> => {
    const run = ++latest;
    if (!network.api) return;
    try {
      const api = await network.api();
      const balances = await Promise.all(
        accounts.map(({ address }) => api.getBalance(address)),
      );
      if (run === latest)
        show(balances.map(balance => fromBase(balance, network.decimals)));
    } catch (e) {
      console.error(e);
    }
  };
};
