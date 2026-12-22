import type PolkadotProvider from '..';
import { DappMethod } from '@/libs/dapp-gate';
import KnownMetadata from '../libs/known-metadata';

const method: DappMethod<PolkadotProvider> = {
  names: ['dot_metadata_get'],
  // Fork: an unconnected site gets an empty answer.
  needs: 'nothing',
  parse: () => undefined,
  run: async ({ isConnected }) =>
    (await isConnected()) ? new KnownMetadata().getAll() : [],
};
export default method;
