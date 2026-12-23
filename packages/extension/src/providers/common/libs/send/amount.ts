// Fork: the one reading of an amount that is typed or pasted, for every chain.
// What can be read in two ways is refused rather than guessed.

export type EnteredAmount =
  | { base: bigint; error?: undefined }
  /** the error is empty while nothing is entered */
  | { base?: undefined; error: string };

/** 1,234 is 1234 to one reader and 1.234 to another; 0,123 or 1234,5 isn't. */
const TWO_WAYS = /^[1-9]\d{0,2},\d{3}$/;
const PLAIN = /^(\d+\.?\d*|\.\d+)$/;

export const parseAmount = (
  text: string,
  { decimals, symbol }: { decimals: number; symbol: string },
): EnteredAmount => {
  const entered = text.trim();
  if (!entered) return { error: '' };
  if (TWO_WAYS.test(entered)) {
    const [before, after] = entered.split(',');
    return {
      error: `${entered} can be read in two ways. Write ${before}.${after} or ${before}${after}.`,
    };
  }
  const isWithComma = !entered.includes('.') && /^[^,]*,[^,]*$/.test(entered);
  const plain = isWithComma ? entered.replace(',', '.') : entered;
  if (!PLAIN.test(plain))
    return { error: 'Invalid amount. Write a plain number, such as 0.5.' };
  const [whole, fraction = ''] = plain.split('.');
  if (fraction.length > decimals)
    return {
      error: `Too many decimals. ${symbol} has ${decimals || 'none'}.`,
    };
  return { base: BigInt(whole + fraction.padEnd(decimals, '0')) };
};
