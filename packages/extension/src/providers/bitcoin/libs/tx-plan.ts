import { calculateSizeBasedOnType } from '../ui/libs/tx-size';
import { PaymentType } from '../types/bitcoin-network';
import { WalletCoin } from '../types';

/** Sparrow's default: coins up to this size on a used address may be dust. */
export const POSSIBLE_DUST_SATS = 1000;

/** txCount counts this coin's own transaction, so above 1 means other history. */
export const isPossibleDust = (value: number, addressTxCount: number): boolean =>
  value <= POSSIBLE_DUST_SATS && addressTxCount > 1;

export const isSpendable = (coin: WalletCoin): boolean =>
  !coin.carriesRunes && !coin.held;

export interface HeldBack {
  /** sats in coins that carry runes */
  runes: number;
  /** sats in coins the user put on hold */
  held: number;
  /** the rest of the balance: inscribed or unconfirmed incoming coins */
  other: number;
  total: number;
}

/** What the balance counts but a send can't use. A coin that both carries runes
 * and is on hold counts as runes: lifting the hold wouldn't free it. */
export const summarizeHeldBack = (
  coins: WalletCoin[],
  balance: number,
): HeldBack => {
  const sum = (list: WalletCoin[]) => list.reduce((s, c) => s + c.value, 0);
  const runes = sum(coins.filter(c => c.carriesRunes));
  const held = sum(coins.filter(c => c.held && !c.carriesRunes));
  const other = Math.max(
    balance - sum(coins.filter(isSpendable)) - runes - held,
    0,
  );
  return { runes, held, other, total: runes + held + other };
};

// Fork: sizes a send exactly. Upstream always priced a change output, so Max
// overpaid by one output, and any remainder became change, even below the
// dust limit (which nodes reject).

export interface BTCSendPlan {
  /** sats the recipient gets */
  amount: number;
  /** sats paid to miners */
  fee: number;
  /** sats back to the sender; 0 means no change output */
  change: number;
  /** inputs can't cover amount + fee */
  insufficient: boolean;
}

export const feeForSize = (
  inputCount: number,
  outputCount: number,
  feeRate: number,
  paymentType: PaymentType,
): number =>
  Math.ceil(
    calculateSizeBasedOnType(inputCount, outputCount, paymentType) * feeRate,
  );

export const planBTCSend = (options: {
  inputCount: number;
  /** sum of all input values, in sats */
  inputTotal: number;
  /** requested amount in sats; ignored when isMax */
  amount: number;
  isMax: boolean;
  /** sat/vB */
  feeRate: number;
  paymentType: PaymentType;
  /** smallest output worth creating, in sats */
  dust: number;
}): BTCSendPlan => {
  const { inputCount, inputTotal, amount, isMax, feeRate, paymentType, dust } =
    options;
  const feeOneOutput = feeForSize(inputCount, 1, feeRate, paymentType);
  if (isMax) {
    const maxAmount = inputTotal - feeOneOutput;
    return {
      amount: Math.max(maxAmount, 0),
      fee: feeOneOutput,
      change: 0,
      insufficient: maxAmount < dust,
    };
  }
  const feeTwoOutputs = feeForSize(inputCount, 2, feeRate, paymentType);
  const change = inputTotal - amount - feeTwoOutputs;
  if (change >= dust) {
    return { amount, fee: feeTwoOutputs, change, insufficient: false };
  }
  // Change would be dust or negative: send without a change output and let
  // the leftover go to the fee, if one output is affordable.
  const leftover = inputTotal - amount;
  return {
    amount,
    fee: Math.max(leftover, feeOneOutput),
    change: 0,
    insufficient: leftover < feeOneOutput,
  };
};

// Fork: coin selection for non-Max sends. Upstream spent every UTXO of the
// account on every send, which links all your coins and pays for inputs that
// aren't needed.

export interface CoinSelection<T> {
  /** the coins to spend, largest first */
  coins: T[];
  plan: BTCSendPlan;
}

const BNB_MAX_TRIES = 100_000;

/**
 * Branch-and-bound for a set that needs no change output, else largest-first
 * until the send is covered. "No change" uses planBTCSend's own rule: the
 * inputs cover amount + one-output fee, and what's left after a two-output fee
 * is below dust (so it goes to the fee). If nothing covers the send, every coin
 * is returned with an insufficient plan.
 */
export const selectCoins = <T extends { value: number }>(options: {
  utxos: T[];
  /** sats the recipient gets */
  amount: number;
  /** sat/vB */
  feeRate: number;
  paymentType: PaymentType;
  dust: number;
  /** inputs spent alongside the selection that fund neither the amount nor the fee (an ordinal) */
  fixedInputs?: number;
}): CoinSelection<T> => {
  const { amount, feeRate, paymentType, dust, fixedInputs = 0 } = options;
  const sorted = [...options.utxos].sort((a, b) => b.value - a.value);
  const planWith = (coins: T[]) =>
    planBTCSend({
      inputCount: coins.length + fixedInputs,
      inputTotal: coins.reduce((sum, c) => sum + c.value, 0),
      amount,
      isMax: false,
      feeRate,
      paymentType,
      dust,
    });

  // Coins worth less than the fee to spend them only make a changeless match worse.
  const inputVBytes =
    calculateSizeBasedOnType(2, 1, paymentType) -
    calculateSizeBasedOnType(1, 1, paymentType);
  const inputFee = inputVBytes * feeRate;
  const candidates = sorted.filter(c => c.value > inputFee);
  const remainingEffective: number[] = new Array(candidates.length + 1).fill(0);
  for (let i = candidates.length - 1; i >= 0; i--)
    remainingEffective[i] =
      remainingEffective[i + 1] + candidates[i].value - inputFee;
  // fee of a tx with no selected coins; each coin adds about inputFee
  const baseFee = feeForSize(fixedInputs, 1, feeRate, paymentType);

  // assigned inside search(); the cast stops TS narrowing it to null here
  let best = null as { picked: number[]; waste: number } | null;
  let tries = 0;
  const picked: number[] = [];
  const search = (i: number, total: number, effective: number) => {
    if (++tries > BNB_MAX_TRIES) return;
    const inputs = picked.length + fixedInputs;
    const low = amount + feeForSize(inputs, 1, feeRate, paymentType);
    const high = amount + feeForSize(inputs, 2, feeRate, paymentType) + dust;
    if (picked.length > 0 && total >= low && total < high) {
      const waste = total - low;
      if (!best || waste < best.waste) best = { picked: [...picked], waste };
      if (waste === 0) tries = BNB_MAX_TRIES; // can't do better
      return;
    }
    // Every candidate adds more value than fee, so overshooting only grows.
    if (picked.length > 0 && total >= high) return;
    if (i === candidates.length) return;
    // 2 sats of slack for per-size rounding in feeForSize
    if (effective + remainingEffective[i] < amount + baseFee - 2) return;
    picked.push(i);
    search(
      i + 1,
      total + candidates[i].value,
      effective + candidates[i].value - inputFee,
    );
    picked.pop();
    search(i + 1, total, effective);
  };
  search(0, 0, 0);

  if (best) {
    const coins = best.picked.map(i => candidates[i]);
    return { coins, plan: planWith(coins) };
  }

  const coins: T[] = [];
  for (const coin of sorted) {
    coins.push(coin);
    const plan = planWith(coins);
    if (!plan.insufficient) return { coins, plan };
  }
  return { coins: sorted, plan: planWith(sorted) };
};
