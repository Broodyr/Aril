import type { SignerPayloadRaw } from '@polkadot/types/types';
import { polkadotEncodeAddress, utf8ToHex } from '@enkryptcom/utils';
import type PolkadotProvider from '..';
import { DappMethod } from '@/libs/dapp-gate';
import {
  asList,
  asObject,
  asText,
  toMessageHex,
} from '@/libs/dapp-gate/params';

const method: DappMethod<PolkadotProvider, { data: string; address: string }> =
  {
    names: ['dot_signer_signRaw'],
    needs: 'account',
    parse: params => {
      const { type, data, address } = asObject<SignerPayloadRaw>(
        asList(params, 1)[0],
        'payload',
      );
      if (type !== 'bytes' && type !== 'payload')
        throw new Error('type is not bytes');
      // throws on an address in no Substrate format
      polkadotEncodeAddress(asText(address, 'address'));
      return {
        // Fork: plain text is signed as the text the popup shows.
        data:
          type === 'payload'
            ? utf8ToHex(asText(data, 'data'))
            : toMessageHex(data),
        address,
      };
    },
    account: ({ address }) => address,
    run: ({ provider, params, account, popup }) =>
      popup(provider.UIRoutes.dotSignMessage, [params.data, account]),
  };
export default method;
