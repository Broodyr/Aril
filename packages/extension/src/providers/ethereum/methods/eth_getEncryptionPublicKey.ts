import type EthereumProvider from '..';
import { DappMethod } from '@/libs/dapp-gate';
import { asList, asText } from '@/libs/dapp-gate/params';

const method: DappMethod<EthereumProvider, string> = {
  names: ['eth_getEncryptionPublicKey'],
  needs: 'account',
  parse: params => asText(asList(params, 1)[0], 'address'),
  account: address => address,
  run: ({ provider, account, network, popup }) =>
    popup(provider.UIRoutes.ethGetEncryptionKey, [account, network.name]),
};
export default method;
