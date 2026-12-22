import { bufferToHex, hexToBuffer } from '@enkryptcom/utils';
import {
  ecrecover,
  fromRpcSig,
  hashPersonalMessage,
  publicToAddress,
} from '@ethereumjs/util';
import type EthereumProvider from '..';
import { DappMethod } from '@/libs/dapp-gate';
import { asList, asText, toMessageHex } from '@/libs/dapp-gate/params';

const method: DappMethod<
  EthereumProvider,
  { message: string; signature: `0x${string}` }
> = {
  names: ['personal_ecRecover'],
  // only maths on what the site sent
  needs: 'nothing',
  parse: params => {
    const [message, signature] = asList(params, 2);
    return {
      message: toMessageHex(message),
      signature: asText(signature, 'signature') as `0x${string}`,
    };
  },
  run: ({ params }) => {
    const hashedMessage = hashPersonalMessage(hexToBuffer(params.message));
    const { v, r, s } = fromRpcSig(params.signature);
    return bufferToHex(publicToAddress(ecrecover(hashedMessage, v, r, s)));
  },
};
export default method;
