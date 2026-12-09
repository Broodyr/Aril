import { PaymentType } from '../types/bitcoin-network';
import { WalletCoin } from '../types';
import {
  feeForSize,
  groupCoins,
  inputVBytes,
  isAssetCoin,
  isSpendable,
} from './tx-plan';

// Fork (WP11): spend coins that carry inscriptions or runes without giving the
// asset away, so their BTC comes free (or, for coins behind a published key,
// so they can move to a fresh address at all).
//
// Sats leave a transaction in the order they came in (ordinals' first-in-
// first-out rule): input 0's sats fill output 0 first, and so on, and the fee
// is whatever is left at the very end. So the inputs are the locked coins
// first, then plain coins, and the outputs are cut along that stream of sats:
// a small output for each inscribed sat, plain outputs for the gaps, and the
// rest last. Every output pays this account's own unused change addresses, so
// a wrong position from the indexer can only put an inscription on another
// output of yours, never on someone else's.
//
// Runes: no runestone is written. By protocol default (ord) every rune of
// every input then goes to the first output that isn't OP_RETURN, output 0,
// which is made an asset output whenever a locked coin carries runes or might.
// A malformed runestone would burn them; a transaction without one can't be
// malformed.

/** Sats kept with each inscription (or with the runes): the P2PKH dust limit,
 * spendable by any wallet that later moves the asset. */
export const ASSET_POSTAGE = 546;

export interface SplitOutput {
  value: number;
  /** holds an inscription or runes: locked, recorded locally */
  asset: boolean;
  /** what it holds, for the confirm screen: "inscription #123", "runes",
   * "whatever the coin carried" */
  carries: string[];
}

export interface SplitPlan<T> {
  inputs: T[];
  outputs: SplitOutput[];
  fee: number;
  /** sats in plain outputs: spendable once this confirms */
  freed: number;
  /** sats in asset outputs */
  kept: number;
}

export type SplitError = 'insufficient' | 'too-many-outputs';

interface Range {
  start: number;
  end: number;
  carries: string[];
}

const mightCarryRunes = (coin: WalletCoin) =>
  coin.carriesRunes || coin.runesUnchecked || coin.localAsset;

/**
 * Lays out one transaction: the locked coins (each with its inscriptions'
 * positions) first, then the plain coins, which pay the fee. maxOutputs is how
 * many unused change addresses there are to pay.
 */
export const planAssetSplit = <T extends WalletCoin>(options: {
  locked: T[];
  plain: T[];
  feeRate: number;
  paymentType: PaymentType;
  maxOutputs: number;
}): SplitPlan<T> | SplitError => {
  const { feeRate, paymentType, maxOutputs } = options;
  // A coin that might carry runes goes first: output 0 then starts with its
  // own sats, so the runes don't end up next to another coin's inscription.
  const locked = [...options.locked].sort(
    (a, b) => Number(mightCarryRunes(b)) - Number(mightCarryRunes(a)),
  );
  const inputs = [...locked, ...options.plain];
  const total = inputs.reduce((s, c) => s + c.value, 0);

  const ranges: Range[] = [];
  let start = 0;
  for (const coin of locked) {
    const unknown =
      coin.localAsset || (coin.inscriptions ?? []).some(i => i.offset === null);
    if (unknown) {
      // No positions to cut by: the whole coin stays one asset output.
      ranges.push({
        start,
        end: start + coin.value,
        carries: coin.inscriptions?.length
          ? coin.inscriptions.map(i => `inscription #${i.number}`)
          : ['whatever this coin carried'],
      });
    } else {
      for (const ins of coin.inscriptions ?? [])
        ranges.push({
          start: start + ins.offset!,
          end: start + ins.offset! + ASSET_POSTAGE,
          carries: [`inscription #${ins.number}`],
        });
    }
    start += coin.value;
  }
  if (locked.some(mightCarryRunes))
    ranges.push({ start: 0, end: ASSET_POSTAGE, carries: ['runes'] });

  // Gaps too small for an output of their own join the asset output before
  // them (or the first one, at the start).
  ranges.sort((a, b) => a.start - b.start);
  const merged: Range[] = [];
  for (const r of ranges) {
    const last = merged[merged.length - 1];
    if (last && r.start - last.end < ASSET_POSTAGE) {
      last.end = Math.max(last.end, r.end);
      last.carries.push(...r.carries);
    } else merged.push({ ...r, carries: [...r.carries] });
  }
  if (!merged.length) return 'insufficient';
  if (merged[0].start < ASSET_POSTAGE) merged[0].start = 0;
  const assetEnd = merged[merged.length - 1].end;
  if (assetEnd > total) return 'insufficient';

  const outputs: SplitOutput[] = [];
  let pos = 0;
  for (const r of merged) {
    if (r.start > pos)
      outputs.push({ value: r.start - pos, asset: false, carries: [] });
    outputs.push({
      value: r.end - r.start,
      asset: true,
      carries: [...new Set(r.carries)],
    });
    pos = r.end;
  }

  const tail = total - pos;
  const feeWithTail = feeForSize(
    inputs.length,
    outputs.length + 1,
    feeRate,
    paymentType,
  );
  let fee: number;
  if (tail - feeWithTail >= ASSET_POSTAGE) {
    fee = feeWithTail;
    outputs.push({ value: tail - feeWithTail, asset: false, carries: [] });
  } else {
    // Too little left for its own output: it stays with the last asset output
    // rather than going to the miners.
    fee = feeForSize(inputs.length, outputs.length, feeRate, paymentType);
    if (tail < fee) return 'insufficient';
    outputs[outputs.length - 1].value += tail - fee;
  }
  if (outputs.length > maxOutputs) return 'too-many-outputs';

  // The fee is the last sats of the stream: none of them may be an asset's.
  const paid = outputs.reduce((s, o) => s + o.value, 0);
  if (paid + fee !== total || paid < assetEnd)
    throw new Error('Asset split: an asset sat would become fee');

  const sum = (asset: boolean) =>
    outputs.filter(o => o.asset === asset).reduce((s, o) => s + o.value, 0);
  return { inputs, outputs, fee, freed: sum(false), kept: sum(true) };
};

/**
 * The coins for one split, and its plan. Every coin on the same addresses goes
 * in too (spendable ones as plain), so none is left behind the key this
 * publishes. When those can't pay the fee, the coins of one more address are
 * added: one already behind a published key if possible, else the smallest
 * that is enough.
 */
export const buildAssetSplit = <T extends WalletCoin>(options: {
  /** the locked coins to free or move */
  locked: T[];
  /** every coin of the account */
  coins: T[];
  feeRate: number;
  paymentType: PaymentType;
  maxOutputs: number;
  /** also take spendable coins from these addresses (move mode passes all
   * exposed ones) */
  plainAddresses?: string[];
}): SplitPlan<T> | SplitError => {
  const { coins, feeRate, paymentType, maxOutputs } = options;
  const addresses = new Set([
    ...options.locked.map(c => c.address),
    ...(options.plainAddresses ?? []),
  ]);
  const key = (c: T) => `${c.txid}:${c.index}`;
  const lockedKeys = new Set(options.locked.map(key));
  const locked = [
    ...options.locked,
    ...coins.filter(
      c =>
        addresses.has(c.address) && isAssetCoin(c) && !lockedKeys.has(key(c)),
    ),
  ];
  const plain = coins.filter(c => addresses.has(c.address) && isSpendable(c));
  const plan = (extra: T[]) =>
    planAssetSplit({
      locked,
      plain: [...plain, ...extra],
      feeRate,
      paymentType,
      maxOutputs,
    });
  const first = plan([]);
  if (first !== 'insufficient') return first;

  // An address that also holds a locked coin is left alone: spending from it
  // would leave that coin behind the key it publishes.
  const inputFee = inputVBytes(paymentType) * feeRate;
  const withAssets = new Set(coins.filter(isAssetCoin).map(c => c.address));
  const groups = groupCoins(
    coins.filter(
      c =>
        !addresses.has(c.address) &&
        !withAssets.has(c.address) &&
        isSpendable(c),
    ),
    c => c.address,
    inputFee,
  ).sort(
    (a, b) =>
      Number(b.coins[0].keyPublic) - Number(a.coins[0].keyPublic) ||
      a.value - b.value,
  );
  for (const group of groups) {
    const result = plan(group.coins);
    if (result !== 'insufficient') return result;
  }
  return 'insufficient';
};
