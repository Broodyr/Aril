import type BitcoinProvider from '..';
import { DappMethod } from '@/libs/dapp-gate';

const method: DappMethod<BitcoinProvider> = {
  names: ['btc_getBalance'],
  needs: 'account',
  account: 'current',
  parse: () => undefined,
  run: async ({ account, network }) => {
    const api = await network.api();
    const balance = parseInt(
      await api.getBalance(network.displayAddress(account.address)),
    );
    return { confirmed: balance, unconfirmed: 0, total: balance };
  },
};
export default method;
