import type EthereumProvider from '..';
import { DappMethod } from '@/libs/dapp-gate';
import { asList, asText } from '@/libs/dapp-gate/params';

const method: DappMethod<
  EthereumProvider,
  { message: string; address: string }
> = {
  names: ['eth_decrypt'],
  needs: 'account',
  parse: params => {
    const [message, address] = asList(params, 2);
    return {
      message: asText(message, 'message'),
      address: asText(address, 'address'),
    };
  },
  account: ({ address }) => address,
  run: ({ provider, params, account, network, popup }) =>
    popup(provider.UIRoutes.ethDecrypt, [
      params.message,
      account,
      network.name,
    ]),
};
export default method;
