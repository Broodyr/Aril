// Fork: MEW's geo and wallet screening is removed. Upstream sent every viewed
// address to partners.mewapi.io and treated an unreachable API as restricted,
// which could lock you out of your own wallet. Nothing is sent now.
const isGeoRestricted = async (): Promise<boolean> => false;

// eslint-disable-next-line @typescript-eslint/no-unused-vars
const isWalletRestricted = async (_walletAddress: string): Promise<boolean> =>
  false;

export { isGeoRestricted, isWalletRestricted };
