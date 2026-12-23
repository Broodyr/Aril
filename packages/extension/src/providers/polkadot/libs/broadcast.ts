import type { ApiPromise } from '@polkadot/api';
import {
  accepted,
  Outcome,
  refused,
  unknown,
} from '@/providers/common/libs/send/broadcast';

// Fork: what a Substrate node's answer to a signed transaction means. A node
// that answers gives a code; anything without one (a lost connection, no answer
// in time) says nothing about the transaction.

const INVALID = 1010;
const BANNED = 1012;
const KNOWN = 1013;
/** 1001 to 1020 are about the transaction it was given */
const isAboutIt = (code: number) => code >= 1001 && code <= 1020;
/** a transaction with its number has been in a block, maybe this one */
const OUTDATED = /outdated|stale/i;
/** true now, but it may have been right when it was first sent */
const NO_LONGER = /bad signature|bad proof/i;

export const broadcastSubstrate = async (
  api: Pick<ApiPromise, 'query'>,
  submit: () => Promise<unknown>,
  { from, nonce }: { from: string; nonce: number },
  mayBeOut: boolean,
): Promise<Outcome> => {
  try {
    await submit();
    return accepted;
  } catch (e: any) {
    const { code } = e ?? {};
    const reason: string = e?.message ?? String(e);
    if (typeof code !== 'number') return unknown(reason);
    if (code === KNOWN) return accepted;
    // a node bans what it has just had, also when that went into a block
    if (code !== BANNED && !isAboutIt(code)) return unknown(reason);
    if (code !== BANNED && !mayBeOut) return refused(reason);
    const account = await (api.query.system.account(from) as Promise<any>)
      .then(({ nonce, providers, sufficients }) => ({
        next: nonce.toNumber() as number,
        isThere: Number(providers) + Number(sufficients ?? 0) > 0,
      }))
      .catch(() => undefined);
    if (!account) return unknown(reason);
    // An emptied account loses its record, and its numbers start again at 0. A
    // node then says that it can't pay the fee.
    if (!account.isThere || account.next < nonce)
      return unknown(
        'This account has been emptied, probably by this very transaction: Activity will show it.',
      );
    if (account.next > nonce)
      return unknown(
        "This account's transaction with the same number has gone through. It is probably this one: Activity will show it.",
      );
    // Its number is still free, so it never went in. Only what holds from now
    // on makes sure that it won't.
    const isOver =
      code === INVALID && !OUTDATED.test(reason) && !NO_LONGER.test(reason);
    return isOver ? refused(reason) : unknown(reason);
  }
};
