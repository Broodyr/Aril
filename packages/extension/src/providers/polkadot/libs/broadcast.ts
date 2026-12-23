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
/** its time to be included is over; whether it already was isn't said */
const EXPIRED = /ancient birth/i;
/** true now, but it may have been right when it was first sent */
const NO_LONGER = /bad signature|bad proof/i;

export const broadcastSubstrate = async (
  api: Pick<ApiPromise, 'rpc' | 'query'>,
  { raw, from, nonce }: { raw: string; from: string; nonce: number },
  mayBeOut: boolean,
): Promise<Outcome> => {
  try {
    await api.rpc.author.submitExtrinsic(raw);
    return accepted;
  } catch (e: any) {
    const { code } = e ?? {};
    const reason: string = e?.message ?? String(e);
    if (typeof code !== 'number') return unknown(reason);
    if (code === KNOWN) return accepted;
    // a node bans what it has just had, also when that went into a block
    if (code !== BANNED && !isAboutIt(code)) return unknown(reason);
    if (code !== BANNED && !mayBeOut) return refused(reason);
    const isUnsure =
      code !== INVALID ||
      [OUTDATED, EXPIRED, NO_LONGER].some(wording => wording.test(reason));
    if (!isUnsure) return refused(reason);
    const next = await (api.query.system.account(from) as Promise<any>)
      .then(account => account.nonce.toNumber() as number)
      .catch(() => undefined);
    if (next !== undefined && next > nonce)
      return unknown(
        "This account's transaction with the same number has gone through. It is probably this one: Activity will show it.",
      );
    // too late to go in, and its number is still free: it never did
    if (next !== undefined && EXPIRED.test(reason)) return refused(reason);
    return unknown(reason);
  }
};
