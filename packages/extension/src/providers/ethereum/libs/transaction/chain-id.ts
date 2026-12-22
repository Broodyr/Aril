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

/**
 * The name of a network the user added, under which everything about it is
 * stored. It follows from the chain ID alone: a name made of the symbol, which
 * a site chooses, was shared by networks with the same one. Those old names
 * all began with "custom-", so none can pass for one of these.
 */
export const addedNetworkName = (chainId: string | number): string => {
  try {
    return `chain-${toHexChainId(chainId)}`;
  } catch {
    return `chain-${chainId}`; // not a number: listed, never used
  }
};
