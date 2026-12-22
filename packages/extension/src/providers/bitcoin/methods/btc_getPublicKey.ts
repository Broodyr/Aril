import type BitcoinProvider from '..';
import { DappMethod } from '@/libs/dapp-gate';
import { recordExposedKey } from '@/libs/exposed-keys';

const method: DappMethod<BitcoinProvider> = {
  names: ['btc_getPublicKey'],
  needs: 'account',
  account: 'current',
  parse: () => undefined,
  run: async ({ account, network, site }) => {
    // Fork (WP12): the site now holds this address's key; WP4-G counts it
    // like an address that has spent.
    await recordExposedKey(
      network.displayAddress(account.address),
      'site-key',
      site.domain,
    );
    return account.address.replace('0x', '');
  },
};
export default method;
