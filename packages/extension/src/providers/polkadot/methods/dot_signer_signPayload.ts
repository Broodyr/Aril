import type { SignerPayloadJSON } from '@polkadot/types/types';
import { polkadotEncodeAddress } from '@enkryptcom/utils';
import type PolkadotProvider from '..';
import { DappMethod } from '@/libs/dapp-gate';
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
    return payload;
  },
  account: ({ address }) => address,
  run: ({ provider, params, account, popup }) =>
    popup(provider.UIRoutes.dotTxApprove, [params, account]),
};
export default method;
