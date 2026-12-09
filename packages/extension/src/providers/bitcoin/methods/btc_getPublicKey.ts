import { MiddlewareFunction } from '@enkryptcom/types';
import { ProviderRPCRequest } from '@/types/provider';
import AccountState from '../libs/accounts-state';
import { getCustomError } from '@/libs/error';
import BitcoinProvider from '..';
import { recordExposedKey } from '@/libs/exposed-keys';

const method: MiddlewareFunction = function (
  this: BitcoinProvider,
  payload: ProviderRPCRequest,
  res,
  next,
): void {
  if (payload.method !== 'btc_getPublicKey') return next();
  else {
    if (payload.options && payload.options.domain) {
      const accountsState = new AccountState();
      accountsState
        .getApprovedAddresses(payload.options.domain)
        .then(accounts => {
          if (accounts.length) {
            this.KeyRing.getAccount(accounts[0]).then(async pubAccounts => {
              // Fork (WP12): the site now holds this address's key; WP4-G
              // counts it like an address that has spent.
              await recordExposedKey(
                this.network.displayAddress(pubAccounts.address),
                'site-key',
                payload.options!.domain,
              );
              res(null, pubAccounts.address.replace('0x', ''));
            });
          } else {
            res(null, '');
          }
        });
    } else {
      res(getCustomError('No domain set!'));
    }
  }
};
export default method;
