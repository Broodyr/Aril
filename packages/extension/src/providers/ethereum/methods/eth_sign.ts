import type EthereumProvider from '..';
import { DappMethod } from '@/libs/dapp-gate';
import { asList, asText, toMessageHex } from '@/libs/dapp-gate/params';

const method: DappMethod<
  EthereumProvider,
  { message: string; address: string }
> = {
  names: ['eth_sign'],
  needs: 'account',
  parse: params => {
    const [address, message] = asList(params, 2);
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
