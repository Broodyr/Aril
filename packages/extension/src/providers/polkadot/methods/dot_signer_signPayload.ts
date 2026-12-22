import type { SignerPayloadJSON } from '@polkadot/types/types';
import { polkadotEncodeAddress } from '@enkryptcom/utils';
import type PolkadotProvider from '..';
import { DappMethod } from '@/libs/dapp-gate';
import { findChain } from '../libs/built-in-chains';
import { asList, asObject, asText } from '@/libs/dapp-gate/params';

const method: DappMethod<PolkadotProvider, SignerPayloadJSON> = {
  names: ['dot_signer_signPayload'],
  needs: 'account',
  parse: params => {
    const payload = asObject<SignerPayloadJSON>(
      asList(params, 1)[0],
      'payload',
    );
    // throws on an address in no Substrate format
    polkadotEncodeAddress(asText(payload.address, 'address'));
    // Fork: the wallet can only say what it signs on its own chains.
    const chain = findChain(asText(payload.genesisHash, 'genesisHash'));
    if (!chain) throw new Error('this wallet has no such chain');
    return { ...payload, genesisHash: chain.genesisHash as `0x${string}` };
  },
  account: ({ address }) => address,
  run: ({ provider, params, account, popup }) =>
    popup(provider.UIRoutes.dotTxApprove, [params, account]),
};
export default method;
