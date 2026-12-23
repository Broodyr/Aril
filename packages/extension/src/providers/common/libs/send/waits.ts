/** How long a name, or what is about to be sent, has to stand unchanged before
 * it is looked up. */
export const NAME_WAIT = 500;
export const TERMS_WAIT = 200;
/** How long an answer may take before it counts as a failure. */
export const PATIENCE = 30_000;
/** How long a node may take before a broadcast's outcome counts as unknown. */
export const BROADCAST_PATIENCE = 30_000;
/** The same for the first of two servers, so that the second gets its turn. */
export const FIRST_PATIENCE = 12_000;
/** How long one request to a Bitcoin, Litecoin or Dogecoin server may take. */
export const REQUEST_PATIENCE = 20_000;
/** How long the first server may take to show a transaction it says it took,
 * and how often it is asked. */
export const SEEN_PATIENCE = 12_000;
export const SEEN_GAP = 1_500;
/** How long the check mark stays after a send. */
export const DONE_STAY = 4500;
/** For networks where an account takes many lookups, some one by one. */
export const LONG_PATIENCE = 60_000;
export const TESTNET_PATIENCE = 240_000;
