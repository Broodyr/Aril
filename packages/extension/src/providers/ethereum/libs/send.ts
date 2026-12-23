import Web3Eth from 'web3-eth';
import { numberToHex } from 'web3-utils';
import { Common, Hardfork } from '@ethereumjs/common';
import { FeeMarketEIP1559Transaction, LegacyTransaction } from '@ethereumjs/tx';
import { bytesToHex } from '@ethereumjs/util';
import { fromBase } from '@enkryptcom/utils';
import { formatFloatingPointValue } from '@/libs/utils/number-formatter';
import {
  SendQuestion,
  SendView,
} from '@/providers/common/libs/send/send-state';
import { GasPriceTypes } from '@/providers/common/types';
import type { EvmNetwork } from '../types/evm-network';
import type { Erc20Token } from '../types/erc20-token';
import { MAX_UNAVAILABLE_NETWORKS, NATIVE_TOKEN_ADDRESS } from './common';
import erc20 from './abi/erc20';
import Transaction from './transaction';
import { decodeCall } from './transaction/calls';
import type { FinalTransaction } from './transaction/describe';
import type { PreparedTransaction } from './transaction/prepared';
import type { GasCosts } from './transaction/types';

// Fork: what a send on an EVM network comes to. The transactions are built
// while the form is filled in, one for each fee tier; the one whose fee is on
// screen goes to the confirm screen, which reads it back and signs it.

export type EvmTier = keyof GasCosts;
type EvmToken = Pick<
  Erc20Token,
  'contract' | 'symbol' | 'decimals' | 'balance' | 'price'
>;

export const isCoin = (token: Pick<EvmToken, 'contract'>): boolean =>
  token.contract === NATIVE_TOKEN_ADDRESS;

/** Upstream's choice: no Max for Optimism's coin. */
export const canSendAll = (network: EvmNetwork, token: EvmToken): boolean =>
  !isCoin(token) || !MAX_UNAVAILABLE_NETWORKS.includes(network.name);

const encodeTransfer = (to: string, amount: bigint) =>
  new new Web3Eth().Contract(erc20 as any).methods
    .transfer(to.toLowerCase(), amount.toString())
    .encodeABI();

/**
 * The transactions for a send, one for each fee tier. While there is no
 * recipient or amount yet, what a send like it would cost.
 */
export const prepareSend = (
  network: Pick<EvmNetwork, 'chainID' | 'node'>,
  { from, to, token, amount }: SendQuestion<EvmToken>,
): Promise<PreparedTransaction> => {
  const balance = BigInt(token.balance ?? 0);
  const common = {
    chainId: network.chainID,
    from: from as `0x${string}`,
  };
  const web3 = new Web3Eth(network.node);
  if (isCoin(token))
    return new Transaction(
      {
        ...common,
        to: (to ?? NATIVE_TOKEN_ADDRESS).toLowerCase() as `0x${string}`,
        value: numberToHex(
          typeof amount === 'bigint' ? amount.toString() : 0,
        ) as `0x${string}`,
        data: '0x',
      },
      web3,
    ).prepareTiers(amount === 'max' ? balance : undefined);
  return new Transaction(
    {
      ...common,
      to: token.contract.toLowerCase() as `0x${string}`,
      value: '0x0',
      data: encodeTransfer(
        to ?? from,
        to ? (amount === 'max' ? balance : (amount ?? 0n)) : 0n,
      ),
    },
    web3,
  ).prepareTiers();
};

export interface EvmPlan {
  /** what goes to the recipient, in base units */
  amount?: bigint;
  /** the selected tier's, in wei */
  fee?: bigint;
  /** why this can't be sent as it is */
  problem: string;
  /** what the user has to agree to first */
  warning: string;
  /** how much of the coin is missing, in wei */
  short: bigint;
  canSend: boolean;
}

export const planSend = (
  view: SendView<EvmToken, PreparedTransaction>,
  network: Pick<EvmNetwork, 'decimals' | 'currencyName'>,
): EvmPlan => {
  const { token, coin, entered, isMax, terms, recipient, isComplete } = view;
  const fee = terms?.tiers[view.tier as EvmTier].fee;
  if (!token || !coin)
    return { fee, problem: '', warning: '', short: 0n, canSend: false };
  const balance = BigInt(token.balance ?? 0);
  const coinBalance = BigInt(coin.balance ?? 0);
  const findMax = () => {
    if (!isCoin(token)) return balance;
    if (fee === undefined) return undefined;
    return balance > fee ? balance - fee : 0n;
  };
  const amount = isMax ? findMax() : entered.base;
  const spends = isCoin(token) && !isMax ? (amount ?? 0n) : 0n;
  const left = coinBalance - spends - (fee ?? 0n);
  const short = left < 0n ? -left : 0n;

  const amountProblem = (): string => {
    if (!isMax && entered.error) return entered.error;
    if (amount === undefined) return '';
    if (short > 0n)
      return `Not enough funds. You are ~${
        formatFloatingPointValue(fromBase(short.toString(), network.decimals))
          .value
      } ${network.currencyName} short.`;
    if (amount === 0n) return isMax ? 'Not enough balance.' : 'Invalid amount.';
    return amount > balance ? 'Not enough balance.' : '';
  };
  const problem =
    amountProblem() ||
    recipient.problem ||
    (isComplete && view.termsError
      ? "Couldn't estimate the network fee: the network may be unreachable, or this transaction would fail."
      : '');
  const isToItself =
    recipient.address?.toLowerCase() === token.contract.toLowerCase();
  return {
    amount,
    fee,
    problem,
    warning: isToItself
      ? `This is the address of the ${token.symbol} contract itself, not of a person. Tokens sent to it are almost always lost.`
      : '',
    short,
    canSend: isComplete && !!terms && !!amount && !problem,
  };
};

/** A transaction and what was shown with it, as they go to the confirm screen. */
export interface PackedTier {
  tx: Record<string, unknown>;
  fee: string;
  l1Fee: string;
  nextNonce: string;
  goingPrice: string;
  preparedAt: number;
}
export const packTier = (
  prepared: PreparedTransaction,
  type: EvmTier,
): PackedTier => ({
  tx: { ...prepared.tiers[type].transaction.toJSON() },
  fee: prepared.tiers[type].fee.toString(),
  l1Fee: prepared.l1Fee.toString(),
  nextNonce: prepared.nextNonce.toString(),
  goingPrice: prepared.goingPrice.toString(),
  preparedAt: prepared.preparedAt,
});
/** Only the tier that was packed is in it. */
export const unpackTier = (
  packed: PackedTier,
  type: EvmTier,
  chainId: string,
): PreparedTransaction => {
  const { tx } = packed;
  const transaction =
    'maxFeePerGas' in tx
      ? FeeMarketEIP1559Transaction.fromTxData(tx as any, {
          common: Common.custom({
            chainId: BigInt(chainId),
            defaultHardfork: Hardfork.London,
          }),
        })
      : LegacyTransaction.fromTxData(tx as any, {
          common: Common.custom({ chainId: BigInt(chainId) }),
        });
  return {
    tiers: {
      [type]: { transaction, fee: BigInt(packed.fee) },
    } as PreparedTransaction['tiers'],
    l1Fee: BigInt(packed.l1Fee),
    nextNonce: BigInt(packed.nextNonce),
    goingPrice: BigInt(packed.goingPrice),
    preparedAt: packed.preparedAt,
  };
};

/** What a send's transaction does, read from the transaction alone. */
export const readSend = (
  tx: FinalTransaction,
): { to: string; amount: bigint; contract: string | null } => {
  const to = tx.to?.toString();
  const call = decodeCall(bytesToHex(tx.data));
  if (to && call.kind === 'none')
    return { to, amount: tx.value, contract: null };
  if (to && call.kind === 'transfer' && !call.extra && tx.value === 0n)
    return { to: call.to, amount: call.amount, contract: to };
  throw new Error("This transaction isn't a send");
};

export const EVM_TIERS: EvmTier[] = [
  GasPriceTypes.ECONOMY,
  GasPriceTypes.REGULAR,
  GasPriceTypes.FAST,
  GasPriceTypes.FASTEST,
];
