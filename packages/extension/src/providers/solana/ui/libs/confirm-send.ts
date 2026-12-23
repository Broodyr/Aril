import bs58 from 'bs58';
import { getSimulationComputeUnits } from '@solana-developers/helpers';
import { Transaction } from '@solana/web3.js';
import { fromBase } from '@enkryptcom/utils';
import { EnkryptAccount } from '@enkryptcom/types';
import { toFeeInfo } from '@/providers/common/libs/fee-info';
import { withAmount } from '@/providers/common/ui/send-transaction/use-send';
import type { ShownSend } from '@/providers/common/ui/verify-transaction/use-confirm';
import { NATIVE_TOKEN_ADDRESS } from '@/providers/ethereum/libs/common';
import type SolanaAPI from '../../libs/api';
import { broadcastSolana } from '../../libs/broadcast';
import { finishSend, readSend } from '../../libs/send';
import type { SolanaNetwork } from '../../types/sol-network';
import type { SolanaConfirmParams } from '../types';
import { TransactionSigner } from './signer';

const decode = ({ encodedTx }: SolanaConfirmParams) =>
  Transaction.from(bs58.decode(encodedTx));

/** Everything shown comes from the instructions that get signed. */
export const showSend = (
  params: SolanaConfirmParams,
  network: SolanaNetwork,
): ShownSend => {
  const { from, to, amount, mint } = readSend(decode(params), params.toAddress);
  if (
    from !== network.displayAddress(params.fromAddress) ||
    (mint ?? NATIVE_TOKEN_ADDRESS) !== params.contract
  )
    throw new Error("This isn't the transaction that was asked for");
  return {
    toAddress: to,
    token: withAmount(params.token, amount),
    fee: toFeeInfo(
      fromBase(params.fee, network.decimals),
      network.currencyName,
      params.coinPrice,
    ),
  };
};

export const signSend = async (
  _shown: ShownSend,
  {
    params,
    network,
    account,
  }: {
    params: SolanaConfirmParams;
    network: SolanaNetwork;
    account: EnkryptAccount;
  },
) => {
  const { web3 } = (await network.api()).api as SolanaAPI;
  const unsigned = decode(params);
  const { transaction, lastValidHeight } = await finishSend(
    web3,
    unsigned,
    () =>
      getSimulationComputeUnits(
        web3 as any,
        unsigned.instructions,
        unsigned.feePayer!,
        [],
      )
        .then(units => units ?? 0)
        .catch(e => {
          console.error('ERROR', e);
          return 0;
        }),
  );
  const signature = await TransactionSigner({
    account,
    network,
    transaction: Buffer.from(transaction.message.serialize()),
  });
  transaction.addSignature(unsigned.feePayer!, signature);
  const hash = bs58.encode(signature);
  const raw = transaction.serialize();
  return {
    send: {
      hash,
      broadcast: (mayBeOut: boolean) =>
        broadcastSolana(
          web3,
          { raw, signature: hash, lastValidHeight },
          mayBeOut,
        ),
    },
  };
};
