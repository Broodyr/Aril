import type { SignerResult } from '@polkadot/api/types';
import { TypeRegistry } from '@polkadot/types';
import type { Call } from '@polkadot/types/interfaces';
import { fromBase, polkadotEncodeAddress } from '@enkryptcom/utils';
import { EnkryptAccount } from '@enkryptcom/types';
import { toFeeInfo } from '@/providers/common/libs/fee-info';
import { withAmount } from '@/providers/common/ui/send-transaction/use-send';
import type { ShownSend } from '@/providers/common/ui/verify-transaction/use-confirm';
import type SubstrateAPI from '../../libs/api';
import { broadcastSubstrate } from '../../libs/broadcast';
import { connected } from '../../libs/connected';
import { readCall, readSendAll } from '../../libs/send';
import type { SubstrateNetwork } from '../../types/substrate-network';
import type { SubstrateConfirmParams } from '../types';
import { TransactionSigner } from './signer';

export interface ShownSubstrateSend extends ShownSend {
  /** the call names no amount: it sends whatever the account can move */
  isEverything: boolean;
}

/** Everything shown comes from the call that gets signed. If that sends
 * everything, the amount is what the signing account can move right now. */
export const showSend = async (
  params: SubstrateConfirmParams,
  network: SubstrateNetwork,
): Promise<ShownSubstrateSend> => {
  const api = await connected(network);
  const call = readCall(api, params.call);
  const toAddress = network.displayAddress(call.to);
  if (toAddress !== network.displayAddress(params.toAddress))
    throw new Error("This isn't the transaction that was asked for");
  const isEverything = call.amount === undefined;
  return {
    toAddress,
    isEverything,
    token: withAmount(
      params.token,
      call.amount ??
        (await readSendAll(
          api,
          network,
          params.fromAddress,
          BigInt(params.fee),
        )),
    ),
    fee: toFeeInfo(
      fromBase(params.fee, network.decimals),
      network.currencyName,
      params.coinPrice,
    ),
  };
};

export const signSend = async (
  _shown: ShownSubstrateSend,
  {
    params,
    network,
    account,
  }: {
    params: SubstrateConfirmParams;
    network: SubstrateNetwork;
    account: EnkryptAccount;
  },
) => {
  const api = await connected(network);
  const signed = await api
    .tx(api.registry.createType('Call', params.call) as Call)
    .signAsync(account.address, {
      signer: {
        signPayload: async (payload): Promise<SignerResult> => {
          const registry = new TypeRegistry();
          registry.setSignedExtensions(payload.signedExtensions);
          const res = await TransactionSigner({
            account,
            network,
            payload: registry.createType('ExtrinsicPayload', payload, {
              version: payload.version,
            }),
          });
          if (res.error) return Promise.reject(res.error);
          return { id: 0, signature: JSON.parse(res.result as string) };
        },
      },
    });
  if (
    polkadotEncodeAddress(signed.signer.toString()) !==
    polkadotEncodeAddress(params.fromAddress)
  )
    throw new Error("The signature isn't this account's");
  const raw = signed.toHex();
  const nonce = signed.nonce.toNumber();
  return {
    send: {
      hash: signed.hash.toHex(),
      broadcast: async (mayBeOut: boolean) =>
        broadcastSubstrate(
          await connected(network),
          async () => ((await network.api()) as SubstrateAPI).submit(raw),
          { from: params.fromAddress, nonce },
          mayBeOut,
        ),
    },
  };
};
