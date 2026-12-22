import { isAddress } from 'web3-utils';
import type EthereumProvider from '..';
import { DappMethod } from '@/libs/dapp-gate';
import { asList, asText, toMessageHex } from '@/libs/dapp-gate/params';

const looksLikeAddress = (value: unknown) =>
  typeof value === 'string' && isAddress(value.toLowerCase());

const method: DappMethod<
  EthereumProvider,
  { message: string; address: string }
> = {
  names: ['personal_sign'],
  needs: 'account',
  parse: params => {
    let [message, address] = asList(params, 2);
    // some sites send them the other way round
    if (looksLikeAddress(message) && !looksLikeAddress(address))
      [message, address] = [address, message];
    return {
      message: toMessageHex(message),
      address: asText(address, 'address'),
    };
  },
  account: ({ address }) => address,
  run: ({ provider, params, account, network, popup }) =>
    popup(provider.UIRoutes.ethSign, [params.message, account, network.name]),
};
export default method;
