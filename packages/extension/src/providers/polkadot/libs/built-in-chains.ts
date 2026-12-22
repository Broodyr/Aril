import networks from '../networks';
import type { SubstrateNetwork } from '../types/substrate-network';

const HASH = /^0x[0-9a-f]{64}$/;

/** Fork: the wallet's network with this genesis hash, however it's written. */
export const findChain = (
  genesisHash: unknown,
): SubstrateNetwork | undefined => {
  if (typeof genesisHash !== 'string') return undefined;
  const hash = genesisHash.toLowerCase();
  if (!HASH.test(hash)) return undefined;
  return (Object.values(networks) as SubstrateNetwork[]).find(
    network => network.genesisHash.toLowerCase() === hash,
  );
};
