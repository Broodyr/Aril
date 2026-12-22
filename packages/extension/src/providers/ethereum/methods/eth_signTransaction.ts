import type EthereumProvider from '..';
import { DappMethod } from '@/libs/dapp-gate';
import { getError } from '@/libs/error';
import { ErrorCodes } from '../types';

const method: DappMethod<EthereumProvider> = {
  names: ['eth_signTransaction'],
  // never signs
  needs: 'nothing',
  parse: () => undefined,
  run: () => {
    throw getError(ErrorCodes.unsupportedMethod);
  },
};
export default method;
