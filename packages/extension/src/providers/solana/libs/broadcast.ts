import {
  Connection,
  PublicKey,
  SendOptions,
  SendTransactionError,
  SystemProgram,
  Transaction,
  VersionedTransaction,
} from '@solana/web3.js';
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

/** the system program's instruction that uses a durable nonce */
const ADVANCE_NONCE = 4;
/** blocks the site's node may be ahead of the wallet's */
const MARGIN = 150;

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
    options,
  }: {
    raw: Uint8Array;
    signature: string;
    lastValidHeight: number;
    /** what a site asked for */
    options?: SendOptions;
  },
  mayBeOut: boolean,
): Promise<Outcome> => {
  try {
    await web3.sendRawTransaction(raw, options);
    return accepted;
  } catch (e) {
    const reason = reasonOf(e);
    // only the node's own answers come as this error
    if (!(e instanceof SendTransactionError)) return unknown(reason);
    if (KNOWN.test(reason)) return accepted;
    if (!mayBeOut)
      return REFUSAL.test(reason) ? refused(reason, e) : unknown(reason);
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

const usesDurableNonce = (tx: Transaction | VersionedTransaction): boolean => {
  if (tx instanceof Transaction) {
    const [first] = tx.instructions;
    return isAdvanceNonce(first?.programId, first?.data);
  }
  const { compiledInstructions, staticAccountKeys } = tx.message;
  const [first] = compiledInstructions;
  return isAdvanceNonce(staticAccountKeys[first?.programIdIndex], first?.data);
};
const isAdvanceNonce = (program?: PublicKey, data?: Uint8Array): boolean =>
  !!program?.equals(SystemProgram.programId) && data?.[0] === ADVANCE_NONCE;

/**
 * The height after which a site's transaction can't go through any more. The
 * site doesn't say, but its block can't be much newer than the newest, so this
 * can only be too high. With a durable nonce it has no end.
 */
export const getLastValidHeight = async (
  transaction: Transaction | VersionedTransaction,
  web3: Pick<Connection, 'getLatestBlockhash'>,
): Promise<number> => {
  if (usesDurableNonce(transaction)) return Infinity;
  return web3.getLatestBlockhash().then(
    ({ lastValidBlockHeight }) => lastValidBlockHeight + MARGIN,
    () => Infinity,
  );
};
