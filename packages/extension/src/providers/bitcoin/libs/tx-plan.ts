import { calculateSizeBasedOnType } from '../ui/libs/tx-size';
import { PaymentType } from '../types/bitcoin-network';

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
