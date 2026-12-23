import { Psbt, Transaction } from '@/providers/bitcoin/libs/bitcoinjs';

/**
 * Fork: inputs of a dApp's PSBT that this key would sign with a sighash type
 * other than ALL. Such a signature doesn't commit to all of the outputs the
 * popup shows (NONE, SINGLE) or to the other inputs (ANYONECANPAY), so the
 * site could redirect the coin after it is signed. An input whose owner can't
 * be told is counted too.
 */
export const unsafeSighashInputs = (psbt: Psbt, publicKey: Buffer): number[] =>
  psbt.data.inputs.flatMap((input, index) => {
    const { sighashType } = input;
    if (sighashType === undefined || sighashType === Transaction.SIGHASH_ALL)
      return [];
    try {
      return psbt.inputHasPubkey(index, publicKey) ? [index] : [];
    } catch {
      return [index];
    }
  });

export const UNSAFE_SIGHASH_MESSAGE =
  'This request asks for a signature that does not cover the whole transaction (a sighash type other than ALL), so the site could change where the coins go after you sign. It is refused.';
