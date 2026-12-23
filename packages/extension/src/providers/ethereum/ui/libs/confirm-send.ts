import { bigIntToHex } from '@ethereumjs/util';
import Web3Eth from 'web3-eth';
import { bufferToHex, fromBase } from '@enkryptcom/utils';
import { EnkryptAccount } from '@enkryptcom/types';
import { toFeeInfo } from '@/providers/common/libs/fee-info';
import { withAmount } from '@/providers/common/ui/send-transaction/use-send';
import type { ShownSend } from '@/providers/common/ui/verify-transaction/use-confirm';
import type { EvmNetwork } from '../../types/evm-network';
import { isSelfSend } from '../../libs/activity-handlers/is-self-send';
import { broadcastEvm } from '../../libs/broadcast';
import { NATIVE_TOKEN_ADDRESS } from '../../libs/common';
import { prepareSend, readSend, unpackTier } from '../../libs/send';
import {
  FRESH_FOR,
  PreparedTransaction,
  stillStands,
} from '../../libs/transaction/prepared';
import type { EvmConfirmParams } from '../types';
import { TransactionSigner } from './signer';

export interface ShownEvmSend extends ShownSend {
  prepared: PreparedTransaction;
}

/** Everything shown comes from the transaction, not from the form. */
const show = (
  prepared: PreparedTransaction,
  params: EvmConfirmParams,
  network: EvmNetwork,
): ShownEvmSend => {
  const { transaction, fee } = prepared.tiers[params.tier];
  const { to, amount, contract } = readSend(transaction);
  if (
    (contract ?? NATIVE_TOKEN_ADDRESS).toLowerCase() !==
      params.contract.toLowerCase() ||
    to.toLowerCase() !== params.toAddress.toLowerCase()
  )
    throw new Error("This isn't the transaction that was asked for");
  return {
    prepared,
    toAddress: network.displayAddress(to),
    token: withAmount(params.token, amount),
    fee: toFeeInfo(
      fromBase(fee.toString(), network.decimals),
      network.currencyName,
      params.coinPrice,
    ),
  };
};

export const showSend = (
  params: EvmConfirmParams,
  network: EvmNetwork,
): ShownEvmSend =>
  show(
    unpackTier(params.prepared, params.tier, network.chainID),
    params,
    network,
  );

/** The same send, looked at anew. */
const prepareAgain = async (
  { prepared, token: { amount } }: ShownEvmSend,
  params: EvmConfirmParams,
  network: EvmNetwork,
) => {
  const isCoin = params.contract === NATIVE_TOKEN_ADDRESS;
  const isAll = params.isMax && isCoin;
  const balance = isAll
    ? await new Web3Eth(network.node).getBalance(params.fromAddress)
    : amount;
  return prepareSend(network, {
    from: params.fromAddress,
    to: params.toAddress,
    token: { ...params.token, contract: params.contract, balance },
    amount: isAll ? 'max' : BigInt(amount),
  }).then(now => ({
    now,
    stands: stillStands(prepared, params.tier, now),
  }));
};

export const signSend = async (
  shown: ShownEvmSend,
  {
    params,
    network,
    account,
    show: showNext,
  }: {
    params: EvmConfirmParams;
    network: EvmNetwork;
    account: EnkryptAccount;
    show: (next: ShownEvmSend, notice: string) => void;
  },
) => {
  const { prepared } = shown;
  if (Date.now() - prepared.preparedAt >= FRESH_FOR) {
    const { now, stands } = await prepareAgain(shown, params, network);
    if (!stands) {
      showNext(
        show(now, params, network),
        `The network has moved on since this was shown, so the fee${
          params.isMax && params.contract === NATIVE_TOKEN_ADDRESS
            ? ' and the amount are new ones'
            : ' is a new one'
        }. Check it, then confirm again.`,
      );
      return undefined;
    }
  }
  const { transaction } = prepared.tiers[params.tier];
  const signed = await TransactionSigner({
    account,
    network,
    payload: transaction,
  });
  if (
    signed.getSenderAddress().toString().toLowerCase() !==
    params.fromAddress.toLowerCase()
  )
    throw new Error("The signature isn't this account's");
  const signedTx = bufferToHex(signed.serialize());
  const hash = bufferToHex(signed.hash());
  return {
    send: {
      hash,
      broadcast: (mayBeOut: boolean) =>
        broadcastEvm(network, signedTx, hash, mayBeOut),
    },
    activity: {
      // Fork: a send to yourself reads "Moving to yourself", not "Receiving".
      isIncoming: false,
      isSelfTransfer: isSelfSend(
        params.fromAddress,
        shown.toAddress,
        params.fromAddress,
      ),
      nonce: bigIntToHex(transaction.nonce),
      // Fork: so Speed up and Cancel can rebuild it.
      signedTx,
    },
  };
};
