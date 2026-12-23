import { isEqual } from 'lodash';
import { fromBase } from '@enkryptcom/utils';
import { EnkryptAccount } from '@enkryptcom/types';
import type { Outcome } from '@/providers/common/libs/send/broadcast';
import { toFeeInfo } from '@/providers/common/libs/fee-info';
import { withAmount } from '@/providers/common/ui/send-transaction/use-send';
import type { ShownSend } from '@/providers/common/ui/verify-transaction/use-confirm';
import type BitcoinAPI from '../../libs/api';
import { addAssetSplitTx, addLocalAssetCoins } from '../../libs/asset-coins';
import { forgetHDScan, markHDAddressUsed } from '../../libs/hd-account';
import { readTxInfo, SplitOutput } from '../../libs/send';
import { forgetSpend, noteSpend } from '../../libs/spent-coins';
import type { BitcoinNetwork } from '../../types/bitcoin-network';
import type { BitcoinConfirmParams } from '../types';
import { TransactionSigner } from './signer';

export interface ShownBitcoinSend extends ShownSend {
  splitOutputs?: SplitOutput[];
}

/** Everything shown comes from the inputs and outputs that get signed. */
export const showSend = (
  params: BitcoinConfirmParams,
  network: BitcoinNetwork,
): ShownBitcoinSend => {
  const { fee, outputs } = readTxInfo(params.txInfo);
  const { splitOutputs, toAddress, changeAddress } = params;
  const expected = splitOutputs
    ? splitOutputs.map(({ address, value }) => ({ address, value }))
    : outputs.map(({ value }, i) => ({
        address: [toAddress, changeAddress][i],
        value,
      }));
  if (!isEqual(outputs, expected))
    throw new Error("This isn't the transaction that was asked for");
  // of a split: what comes free, and where the last of it goes
  const plain = splitOutputs?.filter(o => !o.asset) ?? [];
  const freed = plain.reduce((sum, o) => sum + o.value, 0);
  return {
    splitOutputs,
    toAddress: splitOutputs
      ? (plain[plain.length - 1] ?? splitOutputs[0]).address
      : outputs[0].address,
    token: withAmount(
      params.token,
      BigInt(splitOutputs ? freed : outputs[0].value),
    ),
    fee: toFeeInfo(
      fromBase(String(fee), network.decimals),
      network.currencyName,
      params.token.price,
    ),
  };
};

export const signSend = async (
  _shown: ShownBitcoinSend,
  {
    params,
    network,
    account,
  }: {
    params: BitcoinConfirmParams;
    network: BitcoinNetwork;
    account: EnkryptAccount;
  },
) => {
  const { splitOutputs, changePath } = params;
  const signed = await TransactionSigner({
    account,
    network,
    payload: params.txInfo,
  });
  const txid = signed.getId();
  const raw = signed.toHex();
  // Fork (WP11): lock the asset outputs before any indexer sees them.
  if (splitOutputs) {
    await addLocalAssetCoins(
      network.networkInfo.name,
      splitOutputs
        .map((o, i) => (o.asset ? `${txid}:${i}` : ''))
        .filter(Boolean),
    );
    await addAssetSplitTx(network.name, txid);
  }
  return {
    send: {
      hash: txid,
      broadcast: async (mayBeOut: boolean) => {
        await noteSpend(network.networkInfo.name, txid, params.txInfo.inputs);
        const api = (await network.api()) as BitcoinAPI;
        return api.send(raw, txid, mayBeOut);
      },
      after: async ({ kind }: Outcome) => {
        if (kind === 'refused')
          await forgetSpend(network.networkInfo.name, txid);
        if (!account.extendedPublicKey) return;
        // the next lookup has to see it
        forgetHDScan(account, network.networkInfo);
        if (changePath && kind !== 'refused')
          await markHDAddressUsed(account, network.networkInfo, changePath);
      },
    },
  };
};
