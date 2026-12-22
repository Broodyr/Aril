import type { FinalTransaction } from './describe';
import type { GasCosts } from './types';

export interface PreparedTier {
  transaction: FinalTransaction;
  /** the most it can cost: gas limit × max price + the L1 fee */
  fee: bigint;
}
export interface PreparedTransaction {
  tiers: Record<keyof GasCosts, PreparedTier>;
  l1Fee: bigint;
  /** the next nonce the network expects */
  nextNonce: bigint;
  /** the least the next block takes per gas */
  goingPrice: bigint;
  preparedAt: number;
}

const maxPrice = (tx: FinalTransaction): bigint =>
  'maxFeePerGas' in tx ? tx.maxFeePerGas : tx.gasPrice;

export const maxGasCost = (tx: FinalTransaction): bigint =>
  tx.gasLimit * maxPrice(tx);

/** How long a prepared transaction can be signed without looking again. */
export const FRESH_FOR = 20_000;

/**
 * Fork: whether what was shown still stands, given another look at the
 * network. If it does, the transaction that was shown is signed as it is; if
 * not, the new one has to be shown first.
 */
export const stillStands = (
  shown: PreparedTransaction,
  type: keyof GasCosts,
  now: PreparedTransaction,
): boolean => {
  const { transaction, fee } = shown.tiers[type];
  return (
    transaction.nonce === now.tiers[type].transaction.nonce &&
    transaction.gasLimit >= now.tiers[type].transaction.gasLimit &&
    maxPrice(transaction) >= now.goingPrice &&
    // the L1 fee isn't signed, so a rise only shows in the total
    now.l1Fee - shown.l1Fee <= fee / 10n
  );
};
