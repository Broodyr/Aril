import { PublicKey } from '@solana/web3.js';
import { EnkryptAccount, SignerType } from '@enkryptcom/types';
import type PublicKeyRing from '@/libs/keyring/public-keyring';
import type { BaseNetwork } from '@/types/base-network';

const isAddress = (address: string): boolean => {
  try {
    const addPub = new PublicKey(address);
    return PublicKey.isOnCurve(addPub.toBytes());
  } catch {
    return false;
  }
};

/** The wallet's Solana account with this address, or its first one when no
 * address is given. Accounts of other chains never match. */
const getSolanaAccount = async (
  keyring: PublicKeyRing,
  network: Pick<BaseNetwork, 'displayAddress'>,
  address?: string,
): Promise<EnkryptAccount | undefined> => {
  const accounts = await keyring.getAccounts([SignerType.ed25519sol]);
  if (!address) return accounts[0];
  return accounts.find(acc => network.displayAddress(acc.address) === address);
};

export { isAddress, getSolanaAccount };
