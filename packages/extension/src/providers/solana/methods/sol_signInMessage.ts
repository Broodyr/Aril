import type SolanaProvider from '..';
import { DappMethod, unauthorized } from '@/libs/dapp-gate';
import { asList, asObject, asText } from '@/libs/dapp-gate/params';
import AccountState from '../libs/accounts-state';
import { getSolanaAccount } from '../libs/utils';
import { SolSignInResponse } from '../ui/types';

const HEX_MESSAGE = /^(0x)?([0-9a-f]{2})*$/i;

/** The request as sent, for the popup, and the address it names. */
interface MessageRequest {
  json: string;
  address: string;
}

export const signMessage: DappMethod<SolanaProvider, MessageRequest> = {
  names: ['sol_signMessage'],
  needs: 'account',
  parse: params => {
    const json = asText(asList(params, 1)[0], 'request');
    const { address, message } = asObject<Record<string, unknown>>(
      JSON.parse(json),
      'request',
    );
    if (typeof message !== 'string' || !HEX_MESSAGE.test(message))
      throw new Error('message');
    return { json, address: asText(address, 'address') };
  },
  account: ({ address }) => address,
  run: ({ provider, method, params, network, popup }) =>
    popup(provider.UIRoutes.solSign, [method, params.json, network.name]),
};

/** A site may ask to sign in before it is connected: approving it connects
 * the site, because wallet-standard hands it the account and it goes on to
 * sign messages with it. */
export const signIn: DappMethod<
  SolanaProvider,
  Partial<MessageRequest> & { json: string }
> = {
  names: ['sol_signInMessage'],
  needs: 'nothing',
  parse: params => {
    const json = asText(asList(params, 1)[0], 'request');
    const { address, domain } = asObject<Record<string, unknown>>(
      JSON.parse(json),
      'request',
    );
    // the message has to say what is signed in to
    asText(domain, 'domain');
    return { json, address: address ? asText(address, 'address') : undefined };
  },
  run: async ({ provider, method, params, site, network, popup }) => {
    const account = await getSolanaAccount(
      provider.KeyRing,
      network,
      params.address,
    );
    if (!account || !site.domain) throw unauthorized();
    const response: SolSignInResponse = await popup(provider.UIRoutes.solSign, [
      method,
      params.json,
      network.name,
    ]);
    await new AccountState().addApprovedAddress(response.pubkey, site.domain);
    return response;
  },
};
