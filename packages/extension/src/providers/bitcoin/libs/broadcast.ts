import {
  accepted,
  Outcome,
  refused,
  unknown,
} from '@/providers/common/libs/send/broadcast';

// Fork: what a Bitcoin, Litecoin or Dogecoin server's answer to a signed
// transaction means. The reasons are those of the node software behind them.

export type BitcoinVerdict =
  | { kind: 'accepted' }
  /** spent: its coins are gone, to another transaction or to this very one */
  | { kind: 'refused' | 'spent' | 'unknown'; reason: string };

/** in the mempool, in a block, or its outputs are there already */
const KNOWN = /already[- ](in|known|exists)/i;
const SPENT =
  /missing-?or-?spent|missing-?inputs|missing inputs|mempool-conflict|duplicate/i;

/** Why a server says it doesn't take the transaction. */
export const readRefusal = (reason: string): BitcoinVerdict => {
  if (KNOWN.test(reason)) return { kind: 'accepted' };
  return { kind: SPENT.test(reason) ? 'spent' : 'refused', reason };
};

const NO_ANSWER = "The network didn't confirm this send.";
export const noVerdict = (reason = NO_ANSWER): BitcoinVerdict => ({
  kind: 'unknown',
  reason,
});

export const judge = async (
  verdict: BitcoinVerdict,
  mayBeOut: boolean,
  /** whether the network has this transaction */
  isThere: () => Promise<boolean>,
): Promise<Outcome> => {
  if (verdict.kind === 'accepted') return accepted;
  const { kind, reason } = verdict;
  if (kind === 'unknown') return unknown(reason);
  if (kind === 'refused') return refused(reason);
  const found = await isThere().catch(() => undefined);
  if (found) return accepted;
  return mayBeOut || found === undefined
    ? unknown(
        'Its coins have been spent, probably by this very transaction: Activity will show it.',
      )
    : refused(reason);
};
