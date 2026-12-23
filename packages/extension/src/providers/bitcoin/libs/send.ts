import { BTCAddressPath, NetworkNames } from '@enkryptcom/types';
import { fromBase, toBase } from '@enkryptcom/utils';
import { formatFloatingPointValue } from '@/libs/utils/number-formatter';
import type { SendView } from '@/providers/common/libs/send/send-state';
import { GasPriceTypes } from '@/providers/common/types';
import type { WalletCoin } from '../types';
import type { BitcoinNetwork } from '../types/bitcoin-network';
import type { BTCToken } from '../types/btc-token';
import type { BTCTxInfo } from '../ui/types';
import type BitcoinAPI from './api';
import { checkFee } from './fee-check';
import { buildAssetSplit, SplitError, SplitPlan } from './asset-split';
import {
  BTCSendPlan,
  CoinSelection,
  isAssetCoin,
  isSpendable,
  planBTCSend,
  RecipientOutput,
  selectCoins,
  smallestOutput,
} from './tx-plan';
import { getTxInfo, scriptBytesOf } from './utils';

// Fork: what a Bitcoin, Litecoin or Dogecoin send comes to. All it needs from
// the network is the account's coins, once, and the going fee rates: which
// coins it spends and what it costs are worked out here.

export interface Target {
  address: string;
  path?: BTCAddressPath;
}
export interface AccountCoins {
  /** everything the account holds; only the spendable ones reach a send */
  coins: WalletCoin[];
  /** BIP-84 accounts pay change to their first unused change address */
  change: Target;
  /** (WP11) a split pays several of them, one per output */
  unusedChange: { address: string; path: BTCAddressPath }[];
  /** move mode: sats on exposed addresses that aren't coins yet */
  exposedPending: number;
  /** move mode: the account's own fresh address, if it has one to give */
  moveTo?: string;
}
export type Rates = Record<GasPriceTypes, number>;

export const isBitcoin = (network: Pick<BitcoinNetwork, 'name'>): boolean =>
  [NetworkNames.Bitcoin, NetworkNames.BitcoinTest].includes(network.name);

export const loadCoins = async (
  network: BitcoinNetwork,
  from: string,
  isMoving: boolean,
): Promise<AccountCoins> => {
  const api = (await network.api()) as BitcoinAPI;
  const [coins, change, unusedChange] = await Promise.all([
    api.getCoins(from),
    api.getChangeAddress(from),
    api.getUnusedChangeAddresses(from),
  ]);
  const found = { coins, change, unusedChange, exposedPending: 0 };
  if (!isMoving) return found;
  const exposed = await api.getExposedFunds(from).catch(() => null);
  const listed = coins
    .filter(c => c.keyPublic)
    .reduce((sum, c) => sum + c.value, 0);
  return {
    ...found,
    exposedPending: exposed ? Math.max(exposed.sats - listed, 0) : 0,
    moveTo: change.path
      ? network.displayAddress(await api.getReceiveAddress(from))
      : undefined,
  };
};

export type Split = SplitPlan<WalletCoin> | SplitError | null;
export const isPlan = (plan: Split): plan is SplitPlan<WalletCoin> =>
  !!plan && typeof plan === 'object';

/** Fork (WP11): locked coins (inscriptions, runes) split so that their BTC
 * comes free and each asset keeps an output of its own, all to this account's
 * own unused change addresses. See asset-split.ts. */
export const splitCoins = (
  { coins, unusedChange }: AccountCoins,
  network: BitcoinNetwork,
  feeRate: number | null,
  locked: WalletCoin[],
  plainAddresses?: string[],
): Split => {
  if (feeRate === null || !unusedChange.length) return null;
  return buildAssetSplit({
    locked,
    coins,
    feeRate,
    paymentType: network.networkInfo.paymentType,
    maxOutputs: unusedChange.length,
    plainAddresses,
  });
};

export interface BitcoinPlan {
  /** the custom rate or the tier's, in sat/vB; null while there is none */
  feeRate: number | null;
  /** what goes to the recipient, in sats */
  amount?: bigint;
  /** what the send spends and pays; null without a fee rate or coins */
  selection: CoinSelection<WalletCoin> | null;
  /** each tier's fee in sats; null while the rates aren't known */
  tierFees: Rates | null;
  fee?: number;
  spendable: WalletCoin[];
  spendableSats: number;
  /** move mode, with coins that carry assets: decides every output itself */
  split?: Split;
  problem: string;
  /** what is unusual about a fee rate the user typed; it can be sent only once
   * they have agreed to it */
  oddFee: string;
  /** how many sats are missing */
  short: number;
  canSend: boolean;
}

/** Fork: how long the recipient's script is and the least it can be sent. Only
 * Bitcoin's own limit is known by type; the others keep their network's. */
const recipientOutput = (
  address: string | null,
  network: BitcoinNetwork,
  dust: number,
): RecipientOutput => {
  const scriptBytes = scriptBytesOf(address, network.networkInfo);
  if (!isBitcoin(network) || scriptBytes === undefined)
    return { scriptBytes, minimum: dust };
  const isSegwit = address!
    .toLowerCase()
    .startsWith(`${network.networkInfo.bech32}1`);
  return { scriptBytes, minimum: smallestOutput(scriptBytes, isSegwit) };
};

export const planSend = (
  view: SendView<BTCToken, AccountCoins>,
  {
    network,
    rates,
    customRate,
    isMoving,
  }: {
    network: BitcoinNetwork;
    rates: Rates | undefined;
    customRate: number | null;
    /** only the coins whose public key is out */
    isMoving: boolean;
  },
): BitcoinPlan => {
  const { terms, isMax, entered, recipient } = view;
  const { paymentType } = network.networkInfo;
  const dust = Number(toBase(network.dust.toString(), network.decimals));
  const output = recipientOutput(recipient.address, network, dust);
  const minimum = output.minimum!;
  const coins = terms?.coins ?? [];
  const spendable = coins.filter(
    c => isSpendable(c) && (!isMoving || c.keyPublic),
  );
  const spendableSats = spendable.reduce((sum, c) => sum + c.value, 0);

  // Max spends every coin; any other send picks only the coins it needs.
  const select = (feeRate: number): CoinSelection<WalletCoin> =>
    isMax
      ? {
          coins: spendable,
          plan: planBTCSend({
            inputCount: spendable.length,
            inputTotal: spendableSats,
            amount: 0,
            isMax: true,
            feeRate,
            paymentType,
            dust,
            recipient: output,
          }),
        }
      : selectCoins({
          utxos: spendable,
          amount: Number(entered.base ?? 0n),
          feeRate,
          paymentType,
          dust,
          recipient: output,
          // Spend every coin of an address together, so none is left behind
          // the public key this send publishes. A single-address account gets
          // its change back on that address anyway, so it gains nothing.
          groupKey: terms?.change.path ? c => c.address : undefined,
        });
  const feeRate = customRate ?? rates?.[view.tier] ?? null;
  // without the coins neither what it spends nor what it costs is known
  const selection = feeRate === null || !terms ? null : select(feeRate);
  const feeAt = (tier: GasPriceTypes) => select(rates![tier]).plan.fee;
  const tierFees =
    rates && terms
      ? ({
          [GasPriceTypes.ECONOMY]: feeAt(GasPriceTypes.ECONOMY),
          [GasPriceTypes.REGULAR]: feeAt(GasPriceTypes.REGULAR),
          [GasPriceTypes.FAST]: feeAt(GasPriceTypes.FAST),
          [GasPriceTypes.FASTEST]: feeAt(GasPriceTypes.FASTEST),
        } as Rates)
      : null;

  const exposedAssets = isMoving
    ? coins.filter(c => c.keyPublic && isAssetCoin(c))
    : [];
  const split =
    terms && exposedAssets.length
      ? splitCoins(terms, network, feeRate, exposedAssets, [
          ...new Set(coins.filter(c => c.keyPublic).map(c => c.address)),
        ])
      : undefined;

  const amount = isMax
    ? selection
      ? BigInt(selection.plan.amount)
      : undefined
    : entered.base;
  const fee = split && isPlan(split) ? split.fee : selection?.plan.fee;
  const paid = split && isPlan(split) ? split.freed : Number(amount ?? 0);
  const isPayable = split !== undefined || !selection?.plan.insufficient;
  const oddFee =
    customRate === null
      ? ''
      : checkFee(
          {
            rate: customRate,
            fastest: rates?.[GasPriceTypes.FASTEST],
            ...(isPayable && paid > 0 && { fee, amount: paid }),
          },
          network,
        );
  const common = {
    oddFee,
    feeRate,
    amount,
    selection,
    tierFees,
    fee,
    spendable,
    spendableSats,
    split,
  };
  if (split !== undefined)
    return { ...common, problem: '', short: 0, canSend: isPlan(split) };

  const isShort = !!selection?.plan.insufficient && (isMax || !!amount);
  const short = isShort
    ? Math.max(selection!.plan.amount + selection!.plan.fee - spendableSats, 0)
    : 0;
  const coin = (sats: number) =>
    formatFloatingPointValue(fromBase(String(sats), network.decimals)).value;
  const findProblem = (): string => {
    if (!isMax && entered.error) return entered.error;
    if (isShort) {
      // the balance counts coins that can't be spent, or not yet
      if (!isMoving && BigInt(spendableSats) < BigInt(view.token?.balance ?? 0))
        return 'Not enough to spend: part of your balance is still unconfirmed, holds inscriptions or runes, or is on hold.';
      return spendableSats
        ? `Not enough funds. You are ~${coin(short)} ${network.currencyName} short.`
        : 'Not enough balance.';
    }
    if (amount !== undefined && !isMax) {
      if (amount === 0n) return 'Invalid amount.';
      if (amount < BigInt(minimum))
        return `Minimum amount: ${fromBase(String(minimum), network.decimals)}`;
    }
    return recipient.problem;
  };
  const problem = findProblem();
  return {
    ...common,
    problem,
    short,
    canSend:
      !!terms &&
      !!recipient.address &&
      !!selection &&
      !selection.plan.insufficient &&
      amount !== undefined &&
      amount >= BigInt(minimum) &&
      !problem,
  };
};

/** The transaction of a plan, in the signer's format: the recipient's output
 * first, then the change. */
export const buildSend = (
  { coins, plan }: { coins: WalletCoin[]; plan: BTCSendPlan },
  to: string,
  change: Target,
): { txInfo: BTCTxInfo; change?: Target } => {
  const txInfo = getTxInfo(coins);
  txInfo.outputs.push({ address: to, value: plan.amount });
  if (plan.change <= 0) return { txInfo };
  txInfo.outputs.push({ address: change.address, value: plan.change });
  return { txInfo, change };
};

export interface SplitOutput {
  address: string;
  value: number;
  asset: boolean;
  carries: string[];
}
export const buildSplit = (
  plan: SplitPlan<WalletCoin>,
  { unusedChange }: AccountCoins,
): { txInfo: BTCTxInfo; outputs: SplitOutput[]; change: Target } => {
  const outputs = plan.outputs.map((output, i) => ({
    address: unusedChange[i].address,
    value: output.value,
    asset: output.asset,
    carries: output.carries,
  }));
  const txInfo = getTxInfo(plan.inputs);
  txInfo.outputs = outputs.map(({ address, value }) => ({ address, value }));
  return { txInfo, outputs, change: unusedChange[outputs.length - 1] };
};

/** What a transaction pays, read from what gets signed. */
export const readTxInfo = ({
  inputs,
  outputs,
}: BTCTxInfo): {
  fee: number;
  outputs: { address: string; value: number }[];
} => {
  const spent = inputs.reduce((sum, i) => sum + i.witnessUtxo.value, 0);
  const paid = outputs.reduce((sum, o) => sum + o.value, 0);
  if (!inputs.length || !outputs.length || !(spent >= paid))
    throw new Error("This transaction doesn't add up");
  return { fee: spent - paid, outputs };
};
