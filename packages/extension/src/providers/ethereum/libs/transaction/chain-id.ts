import { toBN } from 'web3-utils';

/**
 * Fork: whether a chain ID a dApp put in its transaction is the active
 * network's. The popup shows the active network and broadcasts there, so a
 * transaction signed for another chain would be valid somewhere the user
 * never saw. Anything that isn't a number counts as a mismatch.
 */
export const isActiveChainId = (
  requested: unknown,
  active: string | number,
): boolean => {
  if (typeof requested !== 'string' && typeof requested !== 'number')
    return false;
  try {
    return toBN(requested).eq(toBN(active));
  } catch {
    return false;
  }
};

/** A network's chain ID as sites expect it: lowercase hex, no padding. */
export const toHexChainId = (chainId: string | number): `0x${string}` =>
  `0x${toBN(chainId).toString(16)}`;
