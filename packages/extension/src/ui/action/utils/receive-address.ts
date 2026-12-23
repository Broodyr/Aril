import type { EnkryptAccount } from '@enkryptcom/types';
import type { BitcoinNetwork } from '@/providers/bitcoin/types/bitcoin-network';
import type { BaseNetwork } from '@/types/base-network';
import { ProviderName } from '@/types/provider';

/** Fork: the address to give to someone who pays you. */
export interface ReceiveAddress {
  address: string;
  /** false: no server could say in time whether it was used before */
  isChecked: boolean;
}

/** Whether an account has a new address for each payment: finding the next
 * takes a look at the chain. The others have one address. */
export const hasManyAddresses = (
  network: BaseNetwork,
  account: Partial<EnkryptAccount>,
): boolean =>
  network.provider === ProviderName.bitcoin && !!account.extendedPublicKey;

/**
 * The next unused address of the account. If that takes longer than `patience`
 * or fails, the next one that this device knows of. Called once per showing:
 * an answer that comes later never replaces what was given.
 */
export const findReceiveAddress = async (
  network: BaseNetwork,
  account: EnkryptAccount,
  patience: number,
): Promise<ReceiveAddress> => {
  if (!hasManyAddresses(network, account))
    return {
      address: network.displayAddress(account.address),
      isChecked: true,
    };
  const bitcoin = network as BitcoinNetwork;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const address = await Promise.race([
      bitcoin.getReceiveAddress(account.address),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error('Finding an unused address took too long')),
          patience,
        );
      }),
    ]);
    return { address, isChecked: true };
  } catch (e) {
    console.error(e);
    return {
      address: await bitcoin.getLikelyReceiveAddress(account),
      isChecked: false,
    };
  } finally {
    clearTimeout(timer);
  }
};
