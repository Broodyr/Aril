import { calculateSizeBasedOnType } from '../ui/libs/tx-size';
import { PaymentType } from '../types/bitcoin-network';
import { WalletCoin } from '../types';

/** Sparrow's default: coins up to this size on a used address may be dust. */
export const POSSIBLE_DUST_SATS = 1000;

/** txCount counts this coin's own transaction, so above 1 means other history. */
export const isPossibleDust = (
  value: number,
  addressTxCount: number,
): boolean => value <= POSSIBLE_DUST_SATS && addressTxCount > 1;

/** Carries an inscription or runes (or might): never spent as plain BTC. WP11
 * can split it so the BTC comes free and the asset keeps an output. */
export const isAssetCoin = (coin: WalletCoin): boolean =>
  coin.carriesRunes || coin.localAsset || !!coin.inscriptions?.length;

export const isSpendable = (coin: WalletCoin): boolean =>
  !isAssetCoin(coin) && !coin.held;

export interface HeldBack {
  /** sats in coins that carry runes or inscriptions */
  assets: number;
  /** sats in coins the user put on hold */
  held: number;
  /** the rest of the balance: unconfirmed incoming coins */
  other: number;
  total: number;
}

/** What the balance counts but a send can't use. A coin that both carries an
 * asset and is on hold counts as an asset: lifting the hold wouldn't free it. */
export const summarizeHeldBack = (
  coins: WalletCoin[],
  balance: number,
): HeldBack => {
  const sum = (list: WalletCoin[]) => list.reduce((s, c) => s + c.value, 0);
  const assets = sum(coins.filter(isAssetCoin));
  const held = sum(coins.filter(c => c.held && !isAssetCoin(c)));
  const other = Math.max(
    balance - sum(coins.filter(isSpendable)) - assets - held,
    0,
  );
  return { assets, held, other, total: assets + held + other };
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

const OWN_SCRIPT_BYTES = {
  [PaymentType.P2WPKH]: 22,
  [PaymentType.P2PKH]: 25,
};
/** Outputs are taken to be of the account's own type; `recipientBytes` is the
 * length of the recipient's script, which can be another. */
export const feeForSize = (
  inputCount: number,
  outputCount: number,
  feeRate: number,
  paymentType: PaymentType,
  recipientBytes = OWN_SCRIPT_BYTES[paymentType],
): number =>
  Math.ceil(
    (calculateSizeBasedOnType(inputCount, outputCount, paymentType) +
      recipientBytes -
      OWN_SCRIPT_BYTES[paymentType]) *
      feeRate,
  );

const DUST_RATE = 3;
/**
 * The smallest output nodes pass on, in sats: three times what it would cost to
 * have it and spend it at 1 sat/vB (Bitcoin Core's GetDustThreshold).
 */
export const smallestOutput = (scriptBytes: number, isSegwit: boolean) =>
  DUST_RATE * (8 + 1 + scriptBytes + (isSegwit ? 67 : 148));

/** What is known of the recipient's output, once there is a recipient. */
export interface RecipientOutput {
  scriptBytes?: number;
  /** the least they can be sent, in sats */
  minimum?: number;
}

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
  /** smallest change worth creating, in sats */
  dust: number;
  recipient?: RecipientOutput;
}): BTCSendPlan => {
  const { inputCount, inputTotal, amount, isMax, feeRate, paymentType, dust } =
    options;
  const { scriptBytes, minimum = dust } = options.recipient ?? {};
  const feeFor = (outputs: number) =>
    feeForSize(inputCount, outputs, feeRate, paymentType, scriptBytes);
  const feeOneOutput = feeFor(1);
  if (isMax) {
    const maxAmount = inputTotal - feeOneOutput;
    return {
      amount: Math.max(maxAmount, 0),
      fee: feeOneOutput,
      change: 0,
      insufficient: maxAmount < minimum,
    };
  }
  const feeTwoOutputs = feeFor(2);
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
  /** coins with the same key are spent together or not at all (see groupCoins) */
  groupKey?: (coin: T) => string;
  recipient?: RecipientOutput;
}): CoinSelection<T> => {
  const { amount, feeRate, paymentType, dust, recipient } = options;
  const feeFor = (inputs: number, outputs: number) =>
    feeForSize(inputs, outputs, feeRate, paymentType, recipient?.scriptBytes);
  const planWith = (coins: T[]) =>
    planBTCSend({
      inputCount: coins.length,
      inputTotal: coins.reduce((sum, c) => sum + c.value, 0),
      amount,
      isMax: false,
      feeRate,
      paymentType,
      dust,
      recipient,
    });
  const largestFirst = (coins: T[]) =>
    [...coins].sort((a, b) => b.value - a.value);

  // Coins worth less than the fee to spend them only make a changeless match worse.
  const inputFee = inputVBytes(paymentType) * feeRate;
  const units = groupCoins(options.utxos, options.groupKey, inputFee);
  const candidates = units.filter(u => u.value > u.coins.length * inputFee);
  const remainingEffective: number[] = new Array(candidates.length + 1).fill(0);
  for (let i = candidates.length - 1; i >= 0; i--)
    remainingEffective[i] =
      remainingEffective[i + 1] +
      candidates[i].value -
      candidates[i].coins.length * inputFee;
  // fee of a tx with no selected coins; each coin adds about inputFee
  const baseFee = feeFor(0, 1);

  // assigned inside search(); the cast stops TS narrowing it to null here
  let best = null as { picked: number[]; waste: number } | null;
  let tries = 0;
  const picked: number[] = [];
  const search = (
    i: number,
    total: number,
    effective: number,
    coinCount: number,
  ) => {
    if (++tries > BNB_MAX_TRIES) return;
    const low = amount + feeFor(coinCount, 1);
    const high = amount + feeFor(coinCount, 2) + dust;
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
    const unit = candidates[i];
    picked.push(i);
    search(
      i + 1,
      total + unit.value,
      effective + unit.value - unit.coins.length * inputFee,
      coinCount + unit.coins.length,
    );
    picked.pop();
    search(i + 1, total, effective, coinCount);
  };
  search(0, 0, 0, 0);

  if (best) {
    const coins = largestFirst(best.picked.flatMap(i => candidates[i].coins));
    return { coins, plan: planWith(coins) };
  }

  const coins: T[] = [];
  for (const unit of units) {
    coins.push(...unit.coins);
    const plan = planWith(coins);
    if (!plan.insufficient) return { coins: largestFirst(coins), plan };
  }
  const all = largestFirst(units.flatMap(u => u.coins));
  return { coins: all, plan: planWith(all) };
};

/** vbytes one more P2WPKH (or the network's) input adds */
export const inputVBytes = (paymentType: PaymentType): number =>
  calculateSizeBasedOnType(2, 1, paymentType) -
  calculateSizeBasedOnType(1, 1, paymentType);

/**
 * Fork: coins spent together, largest total first. With a key (the coin's
 * address), every coin of an address goes into one unit: spending one coin
 * publishes the address's public key, and a coin left behind would then sit
 * behind it (Bitcoin Core's avoid_partial_spends). It also links nothing new,
 * since the address already links them. A coin worth less than its own input
 * fee stays out of a unit that has others: spending it costs more than it holds.
 * Without a key every coin is its own unit.
 */
export const groupCoins = <T extends { value: number }>(
  coins: T[],
  key: ((coin: T) => string) | undefined,
  inputFee: number,
): { coins: T[]; value: number }[] => {
  const groups = new Map<string, T[]>();
  coins.forEach((coin, i) => {
    const k = key ? key(coin) : String(i);
    groups.set(k, [...(groups.get(k) ?? []), coin]);
  });
  return [...groups.values()]
    .map(group => {
      const worth = group.filter(c => c.value > inputFee);
      const kept = (worth.length ? worth : group).sort(
        (a, b) => b.value - a.value,
      );
      return { coins: kept, value: kept.reduce((s, c) => s + c.value, 0) };
    })
    .sort((a, b) => b.value - a.value);
};
