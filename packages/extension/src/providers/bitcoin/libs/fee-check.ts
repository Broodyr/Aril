import { fromBase } from '@enkryptcom/utils';
import type { BitcoinNetwork } from '../types/bitcoin-network';

// Fork: a fee rate typed by hand can be a slip, such as 500 for 5.00. Such a fee
// can still be meant, so it only has to be confirmed.

/** times the fastest tier's rate */
const HIGH_RATE = 3;
/** of the amount */
const HIGH_SHARE = 0.03;

const round = (n: number) => String(Number(n.toPrecision(n < 100 ? 2 : 3)));

/** What to confirm about the fee of a rate the user typed; '' for nothing. */
export const checkFee = (
  {
    rate,
    fastest,
    fee,
    amount,
    isShareChecked = true,
  }: {
    /** sat/vB */
    rate: number;
    /** the fastest tier's; undefined when the going rates aren't known */
    fastest?: number;
    /** sats; undefined until there is a transaction */
    fee?: number;
    /** sats the recipient gets */
    amount?: number;
    isShareChecked?: boolean;
  },
  network: Pick<BitcoinNetwork, 'decimals' | 'currencyName'>,
): string => {
  const isHighRate = !fastest || rate > HIGH_RATE * fastest;
  const share = fee && amount ? fee / amount : 0;
  if (!isHighRate && !(isShareChecked && share > HIGH_SHARE)) return '';
  const compared = !fastest
    ? "The going rates aren't known, so it can't be compared with them."
    : rate > fastest
      ? `That is ${round(rate / fastest)} times the fastest rate right now (${fastest} sat/vB).`
      : '';
  const coins = fromBase(String(fee ?? 0), network.decimals);
  const what = !fee
    ? `You entered ${rate} sat/vB.`
    : `At ${rate} sat/vB the fee is ${coins} ${network.currencyName}${
        share ? `, ${round(share * 100)}% of the amount` : ''
      }.`;
  return [what, compared].filter(Boolean).join(' ');
};
