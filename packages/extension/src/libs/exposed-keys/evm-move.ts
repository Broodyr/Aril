// Fork (WP12): what the EVM exposed-account card moves next, and where to.

export interface MovableAsset {
  contract?: string;
  /** base units */
  balance: string;
  /** null without a price */
  balanceUSD?: number | null;
}

const held = (a: MovableAsset) => {
  try {
    return BigInt(a.balance || '0') > 0n;
  } catch {
    return false;
  }
};

/**
 * The next asset to move off an account whose key is out: priced tokens
 * first, the chain's own coin last (the old account pays every fee, so it
 * must still hold some while tokens remain). Unpriced tokens, often spam,
 * stay and are only counted.
 */
export const nextAssetToMove = <A extends MovableAsset>(
  assets: A[],
  nativeContract: string,
): { next: A | null; unpriced: number } => {
  const isNative = (a: A) =>
    !a.contract || a.contract.toLowerCase() === nativeContract.toLowerCase();
  const tokens = assets.filter(a => !isNative(a) && held(a));
  const priced = tokens.filter(a => (a.balanceUSD ?? 0) > 0);
  const native = assets.find(a => isNative(a) && held(a));
  return {
    next: priced[0] ?? native ?? null,
    unpriced: tokens.length - priced.length,
  };
};

/** The first other account, not the dApp one, whose key looks unseen. */
export const findUnseenAccount = async <T extends { address: string }>(
  accounts: T[],
  source: string,
  isDapp: (address: string) => boolean,
  looksUnseen: (address: string) => Promise<boolean>,
): Promise<T | null> => {
  for (const candidate of accounts) {
    if (candidate.address.toLowerCase() === source.toLowerCase()) continue;
    if (isDapp(candidate.address)) continue;
    if (await looksUnseen(candidate.address)) return candidate;
  }
  return null;
};
