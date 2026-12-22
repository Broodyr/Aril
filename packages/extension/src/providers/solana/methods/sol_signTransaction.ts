import type SolanaProvider from '..';
import { DappMethod } from '@/libs/dapp-gate';
import { asList, asObject, asText } from '@/libs/dapp-gate/params';
import { SolSignTransactionRequest } from '../ui/types';

const HEX_TRANSACTION = /^(0x)?([0-9a-f]{2})+$/i;

const method: DappMethod<
  SolanaProvider,
  { json: string; address: string; sendOptions: string }
> = {
  names: ['sol_signTransaction', 'sol_signAndSendTransaction'],
  needs: 'account',
  parse: params => {
    const [request, sendOptions] = asList(params, 1);
    const json = asText(request, 'request');
    const { address, hex } = asObject<Partial<SolSignTransactionRequest>>(
      JSON.parse(json),
      'request',
    );
    if (!HEX_TRANSACTION.test(asText(hex, 'transaction')))
      throw new Error('transaction');
    return {
      json,
      address: asText(address, 'address'),
      sendOptions: JSON.stringify(
        sendOptions
          ? asObject(JSON.parse(asText(sendOptions, 'options')), 'options')
          : {},
      ),
    };
  },
  account: ({ address }) => address,
  run: ({ provider, method, params, account, network, popup }) =>
    popup(provider.UIRoutes.solSendTransaction, [
      method,
      params.json,
      params.sendOptions,
      account,
      network.name,
    ]),
};
export default method;
