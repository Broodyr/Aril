import type EthereumProvider from '..';
import { DappMethod } from '@/libs/dapp-gate';
import { asList, asObject } from '@/libs/dapp-gate/params';

const method: DappMethod<EthereumProvider, object> = {
  names: ['wallet_requestPermissions'],
  // repeats the names back; grants nothing
  needs: 'nothing',
  parse: params => asObject(asList(params, 1)[0], 'permissions'),
  run: ({ params }) =>
    Object.keys(params).map(name => ({ parentCapability: name })),
};
export default method;
