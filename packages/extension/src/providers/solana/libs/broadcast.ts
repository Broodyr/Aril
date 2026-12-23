import { Connection, SendTransactionError } from '@solana/web3.js';
import {
  accepted,
  Outcome,
  refused,
  unknown,
} from '@/providers/common/libs/send/broadcast';

// Fork: what a Solana node's answer to a signed transaction means. The node
// tries it out first and passes it on only if that works. A transaction lives
// for about a minute; after that it can't go through any more, so then it is
// certain what became of it.

const KNOWN = /already been processed/i;
/** it ran on the node and failed, or the node can't take it at all */
const REFUSAL =
  /simulation failed|signature verification|invalid|too large|sanitize|decode|deserialize/i;

/** The node's own words, without what web3.js puts around them. */
const reasonOf = (e: any): string =>
  e instanceof SendTransactionError
    ? (e.transactionError?.message ?? e.message)
    : (e?.message ?? String(e));

export const broadcastSolana = async (
  web3: Connection,
  {
    raw,
    signature,
    lastValidHeight,
  }: { raw: Uint8Array; signature: string; lastValidHeight: number },
  mayBeOut: boolean,
): Promise<Outcome> => {
  try {
    await web3.sendRawTransaction(raw);
    return accepted;
  } catch (e) {
    const reason = reasonOf(e);
    // only the node's own answers come as this error
    if (!(e instanceof SendTransactionError)) return unknown(reason);
    if (KNOWN.test(reason)) return accepted;
    if (!mayBeOut)
      return REFUSAL.test(reason) ? refused(reason) : unknown(reason);
    // An earlier try may have got through, whatever this one says.
    const [status, height] = await Promise.all([
      web3
        .getSignatureStatuses([signature], { searchTransactionHistory: true })
        .then(({ value }) => value[0]),
      web3.getBlockHeight('finalized'),
    ]).catch(() => [undefined, undefined] as const);
    if (status) return accepted;
    if (status === null && height !== undefined && height > lastValidHeight)
      return refused(
        'It was not included in time and can no longer go through, so nothing was sent.',
      );
    return unknown(reason);
  }
};
