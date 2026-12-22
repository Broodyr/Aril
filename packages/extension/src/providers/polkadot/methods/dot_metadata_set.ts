import type { MetadataDef } from '@polkadot/extension-inject/types';
import type PolkadotProvider from '..';
import { DappMethod } from '@/libs/dapp-gate';
import { asList, asObject, asText } from '@/libs/dapp-gate/params';

const method: DappMethod<PolkadotProvider, MetadataDef> = {
  names: ['dot_metadata_set'],
  needs: 'site',
  parse: params => {
    const metadata = asObject<MetadataDef>(asList(params, 1)[0], 'metadata');
    asText(metadata.genesisHash, 'genesisHash');
    return metadata;
  },
  run: ({ provider, params, popup }) =>
    popup(provider.UIRoutes.dotUpdateMetadata, [params], { unlock: false }),
};
export default method;
