import type BitcoinProvider from '..';
import { DappMethod } from '@/libs/dapp-gate';
import { asList, asObject, asText } from '@/libs/dapp-gate/params';
import { SignPSBTOptions } from '../types';

// "psbt" and the separator, then whole bytes
const PSBT_HEX = /^70736274ff([0-9a-f]{2})+$/i;

const method: DappMethod<
  BitcoinProvider,
  { psbt: string; options: SignPSBTOptions }
> = {
  names: ['btc_signPsbt'],
  needs: 'account',
  account: 'current',
  parse: params => {
    const [psbt, options] = asList(params, 1);
    if (!PSBT_HEX.test(asText(psbt, 'psbt'))) throw new Error('psbt');
    const { autoFinalized = true } = asObject<Partial<SignPSBTOptions>>(
      options ?? {},
      'options',
    );
    return {
      psbt: psbt as string,
      options: { autoFinalized: !!autoFinalized },
    };
  },
  run: ({ provider, params, account, network, popup }) =>
    popup(provider.UIRoutes.btcSendTransaction, [
      params.psbt,
      params.options,
      account,
      network.name,
    ]),
};
export default method;
