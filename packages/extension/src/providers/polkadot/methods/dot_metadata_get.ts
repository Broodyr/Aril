import type PolkadotProvider from '..';
import { DappMethod } from '@/libs/dapp-gate';
import MetadataStorage from '../libs/metadata-storage';

const method: DappMethod<PolkadotProvider> = {
  names: ['dot_metadata_get'],
  // Fork: an unconnected site gets an empty answer.
  needs: 'nothing',
  parse: () => undefined,
  run: async ({ isConnected }) => {
    if (!(await isConnected())) return [];
    const metadata = await new MetadataStorage().getAllMetadata();
    return Object.keys(metadata).map(genesisHash => ({
      genesisHash,
      specVersion: metadata[genesisHash].specVersion,
    }));
  },
};
export default method;
