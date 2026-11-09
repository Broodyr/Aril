/**
 * Fork: Speed up and Cancel for a pending EVM transaction. Both send another
 * transaction with the same nonce at a higher fee; whichever is mined first
 * stands and the other can never be. Speed up repeats the original; Cancel
 * sends nothing to yourself.
 */
import { Common, Hardfork } from '@ethereumjs/common';
import {
  FeeMarketEIP1559Transaction,
  LegacyTransaction,
  TransactionFactory,
  TransactionType,
} from '@ethereumjs/tx';
import { bytesToHex, hexToBytes } from '@ethereumjs/util';
import { AccessList } from './types';

export type FeeFields =
  { gasPrice: bigint } | { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint };

export interface OriginalTx {
  nonce: bigint;
  /** undefined: the original created a contract */
  to?: string;
  value: bigint;
  data: string;
  gasLimit: bigint;
  fees: FeeFields;
  accessList: AccessList[];
}

export interface ReplacementPlan {
  to?: string;
  value: bigint;
  data: string;
  gasLimit: bigint;
  fees: FeeFields;
  accessList: AccessList[];
  /** The most the network can charge: gas limit × max price + the L1 fee */
  maxNetworkFee: bigint;
  /** How much less the recipient gets, to leave room for the higher fee */
  valueReduction: bigint;
}

export type PlanResult =
  { plan: ReplacementPlan; needsConsent?: boolean } | { refused: string };

export const isRefusal = (r: PlanResult): r is { refused: string } =>
  'refused' in r;

/**
 * Cancel's gas limit: the node's estimate for sending yourself nothing, or
 * 21000 (a plain send before any repricing) when there is none. Sepolia
 * already charges 12000, so a floor would only reserve more than needed.
 */
export const cancelGas = (estimate: bigint): bigint =>
  estimate > 0n ? estimate : 21000n;

/**
 * geth (and the clients that copy it) only take a replacement that raises
 * every fee field by at least 10% of the pending transaction's.
 */
export const minReplacementFee = (old: bigint): bigint =>
  (old * 110n + 99n) / 100n;

export const maxPricePerGas = (fees: FeeFields): bigint =>
  'gasPrice' in fees ? fees.gasPrice : fees.maxFeePerGas;

/**
 * The fees for a replacement: the network's going rate for the picked tier,
 * but never under the 10% minimum over the original's. Keeps the original's
 * kind of fee, so the two always compare the way the node compares them.
 */
export const replacementFees = (
  old: FeeFields,
  market: FeeFields,
): FeeFields => {
  const max = (a: bigint, b: bigint) => (a > b ? a : b);
  if ('gasPrice' in old)
    return {
      gasPrice: max(minReplacementFee(old.gasPrice), maxPricePerGas(market)),
    };
  const marketTip =
    'gasPrice' in market ? market.gasPrice : market.maxPriorityFeePerGas;
  const tip = max(minReplacementFee(old.maxPriorityFeePerGas), marketTip);
  const maxFee = max(
    max(minReplacementFee(old.maxFeePerGas), maxPricePerGas(market)),
    tip,
  );
  return { maxFeePerGas: maxFee, maxPriorityFeePerGas: tip };
};

const hasData = (data: string) => !!data && data !== '0x';

export const planReplacement = (input: {
  original: OriginalTx;
  /** this account, where a Cancel sends to */
  from: string;
  isCancel: boolean;
  market: FeeFields;
  balance: bigint;
  /** L1 data fee of the replacement (OP-stack chains, Scroll), else 0 */
  l1Fee: bigint;
  cancelGasLimit: bigint;
  /** the owner agreed to take the higher fee from what the recipient gets */
  reduceValue: boolean;
  coin: string;
}): PlanResult => {
  const { original, isCancel, balance, l1Fee, coin } = input;
  const fees = replacementFees(original.fees, input.market);
  const base = isCancel
    ? {
        to: input.from,
        value: 0n,
        data: '0x',
        gasLimit: cancelGas(input.cancelGasLimit),
        accessList: [],
      }
    : {
        to: original.to,
        value: original.value,
        data: original.data || '0x',
        gasLimit: original.gasLimit,
        accessList: original.accessList,
      };
  const maxNetworkFee = base.gasLimit * maxPricePerGas(fees) + l1Fee;
  const plan: ReplacementPlan = {
    ...base,
    fees,
    maxNetworkFee,
    valueReduction: 0n,
  };
  if (base.value + maxNetworkFee <= balance) return { plan };
  if (isCancel || base.value === 0n)
    return { refused: `Not enough ${coin} to pay this fee.` };
  // Only a plain send can give up some of its amount; a contract call would
  // do something else with less.
  if (hasData(base.data) || !base.to)
    return {
      refused: `Not enough ${coin} to pay this fee on top of what the transaction sends.`,
    };
  const value = balance - maxNetworkFee;
  if (value <= 0n) return { refused: `Not enough ${coin} to pay this fee.` };
  return {
    plan: { ...plan, value, valueReduction: base.value - value },
    needsConsent: !input.reduceValue,
  };
};

const commonFor = (chainId: bigint) =>
  Common.custom({ chainId }, { hardfork: Hardfork.London });

/**
 * The original from the signed transaction this wallet broadcast. null for a
 * kind this wallet doesn't make, or one signed for another chain.
 */
export const originalFromSigned = (
  signedHex: string,
  chainId: bigint,
): OriginalTx | null => {
  let tx;
  try {
    tx = TransactionFactory.fromSerializedData(hexToBytes(signedHex), {
      common: commonFor(chainId),
    });
  } catch {
    return null;
  }
  if (tx.type === TransactionType.Legacy) {
    // decoding already refused an EIP-155 signature for another chain
    const legacy = tx as LegacyTransaction;
    return {
      nonce: legacy.nonce,
      to: legacy.to?.toString(),
      value: legacy.value,
      data: bytesToHex(legacy.data),
      gasLimit: legacy.gasLimit,
      fees: { gasPrice: legacy.gasPrice },
      accessList: [],
    };
  }
  if (tx.type === TransactionType.FeeMarketEIP1559) {
    const fm = tx as FeeMarketEIP1559Transaction;
    if (fm.chainId !== chainId) return null;
    return {
      nonce: fm.nonce,
      to: fm.to?.toString(),
      value: fm.value,
      data: bytesToHex(fm.data),
      gasLimit: fm.gasLimit,
      fees: {
        maxFeePerGas: fm.maxFeePerGas,
        maxPriorityFeePerGas: fm.maxPriorityFeePerGas,
      },
      accessList: fm.AccessListJSON as AccessList[],
    };
  }
  return null;
};

/** The original as a node returns it (eth_getTransactionByHash). */
export const originalFromRpc = (tx: {
  nonce: number | string | bigint;
  to?: string | null;
  value: number | string | bigint;
  input?: string;
  data?: string;
  gas: number | string | bigint;
  gasPrice?: number | string | bigint | null;
  maxFeePerGas?: number | string | bigint | null;
  maxPriorityFeePerGas?: number | string | bigint | null;
  type?: number | string | bigint | null;
  accessList?: AccessList[] | null;
}): OriginalTx | null => {
  const big = (v: number | string | bigint) => BigInt(v);
  const type = tx.type == null ? 0n : big(tx.type);
  if (type !== 0n && type !== 2n) return null;
  const fees: FeeFields =
    type === 2n && tx.maxFeePerGas != null && tx.maxPriorityFeePerGas != null
      ? {
          maxFeePerGas: big(tx.maxFeePerGas),
          maxPriorityFeePerGas: big(tx.maxPriorityFeePerGas),
        }
      : { gasPrice: big(tx.gasPrice ?? 0) };
  return {
    nonce: big(tx.nonce),
    to: tx.to ?? undefined,
    value: big(tx.value),
    data: tx.input ?? tx.data ?? '0x',
    gasLimit: big(tx.gas),
    fees,
    accessList: tx.accessList ?? [],
  };
};

const hex = (n: bigint) => `0x${n.toString(16)}` as `0x${string}`;

/** The unsigned replacement, ready for the signer. */
export const buildReplacement = (
  plan: ReplacementPlan,
  nonce: bigint,
  chainId: bigint,
): LegacyTransaction | FeeMarketEIP1559Transaction => {
  const common = commonFor(chainId);
  const shared = {
    nonce: hex(nonce),
    to: plan.to as `0x${string}` | undefined,
    value: hex(plan.value),
    data: plan.data as `0x${string}`,
    gasLimit: hex(plan.gasLimit),
  };
  if ('gasPrice' in plan.fees)
    return LegacyTransaction.fromTxData(
      { ...shared, gasPrice: hex(plan.fees.gasPrice) },
      { common },
    );
  return FeeMarketEIP1559Transaction.fromTxData(
    {
      ...shared,
      chainId: hex(chainId),
      maxFeePerGas: hex(plan.fees.maxFeePerGas),
      maxPriorityFeePerGas: hex(plan.fees.maxPriorityFeePerGas),
      accessList: plan.accessList,
      type: '0x02',
    },
    { common },
  );
};
