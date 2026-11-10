/**
 * Fork: a plain send from this address to itself. Only the fee leaves the
 * account, so Activity reads "Moving to yourself", as for BTC, rather than
 * "Sent" or "Received". A token transfer's `to` is the token contract, so it
 * never counts.
 */
export const isSelfSend = (
  from: string,
  to: string | null | undefined,
  address: string,
): boolean =>
  !!to &&
  from.toLowerCase() === address.toLowerCase() &&
  to.toLowerCase() === address.toLowerCase();
