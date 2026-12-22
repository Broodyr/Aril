import type BitcoinProvider from '..';
import { DappMethod } from '@/libs/dapp-gate';
import { asList, asText } from '@/libs/dapp-gate/params';

const method: DappMethod<BitcoinProvider, { message: string; type: string }> = {
  names: ['btc_signMessage'],
  needs: 'account',
  account: 'current',
  parse: params => {
    const [message, type] = asList(params, 1);
    return {
      message: asText(message, 'message'),
      type: type ? asText(type, 'type') : 'ecdsa',
    };
  },
  run: ({ provider, params, account, network, popup }) =>
    popup(provider.UIRoutes.btcSign, [
      params.message,
      params.type,
      account,
      network.name,
    ]),
};
export default method;
