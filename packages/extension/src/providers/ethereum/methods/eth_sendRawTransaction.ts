import type EthereumProvider from '..';
import { DappMethod, FORWARD } from '@/libs/dapp-gate';
import { asList, asText } from '@/libs/dapp-gate/params';
import broadcastTx from '../libs/tx-broadcaster';

const method: DappMethod<EthereumProvider, string> = {
  names: ['eth_sendRawTransaction'],
  // a node call: the transaction is already signed
  needs: 'nothing',
  parse: params => asText(asList(params, 1)[0], 'transaction'),
  run: ({ params, network }) =>
    broadcastTx(params, network.name).catch(() => FORWARD),
};
export default method;
