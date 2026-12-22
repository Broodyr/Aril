import type { MetadataDef } from '@polkadot/extension-inject/types';
import type PolkadotProvider from '..';
import { DappMethod } from '@/libs/dapp-gate';
import { asList, asObject, asText } from '@/libs/dapp-gate/params';
import { findChain } from '../libs/built-in-chains';
import KnownMetadata from '../libs/known-metadata';

const method: DappMethod<
  PolkadotProvider,
  { genesisHash: string; specVersion: number }
> = {
  names: ['dot_metadata_set'],
  needs: 'site',
  parse: params => {
    const { genesisHash, specVersion } = asObject<MetadataDef>(
      asList(params, 1)[0],
      'metadata',
    );
    const chain = findChain(asText(genesisHash, 'genesisHash'));
    if (!chain) throw new Error('this wallet has no such chain');
    if (!Number.isSafeInteger(specVersion)) throw new Error('specVersion');
    return { genesisHash: chain.genesisHash, specVersion };
  },
  // Fork: nothing to ask or to keep, because requests are always read with the
  // metadata of the chain's own node. The site only stops offering its copy.
  run: async ({ params: { genesisHash, specVersion } }) => {
    await new KnownMetadata().add(genesisHash, specVersion);
    return true;
  },
};
export default method;
