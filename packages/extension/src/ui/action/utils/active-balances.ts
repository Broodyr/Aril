import { fromBase } from '@enkryptcom/utils';
import type { EnkryptAccount } from '@enkryptcom/types';
import type { BaseNetwork } from '@/types/base-network';

/**
 * Fork: the balances in the header. They belong to one list of accounts on one
 * network, so an answer to an older question is dropped: it could be another
 * network's, or have been asked before a send. Each account is on its own: one
 * that fails or takes long doesn't keep the others' balances away.
 */
export const activeBalances = (
  show: (index: number, balance: string) => void,
) => {
  let latest = 0;
  return async (
    network: BaseNetwork,
    accounts: Pick<EnkryptAccount, 'address'>[],
  ): Promise<void> => {
    const run = ++latest;
    if (!network.api) return;
    try {
      const api = await network.api();
      await Promise.all(
        accounts.map(async ({ address }, index) => {
          try {
            const balance = await api.getBalance(address);
            if (run === latest)
              show(index, fromBase(balance, network.decimals));
          } catch (e) {
            console.error(e);
          }
        }),
      );
    } catch (e) {
      console.error(e);
    }
  };
};
