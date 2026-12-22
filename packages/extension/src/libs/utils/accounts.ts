import {
  EnkryptAccount,
  NetworkNames,
  SignerType,
  WalletType,
} from '@enkryptcom/types';
import PublicKeyRing from '../keyring/public-keyring';
import { getNetworkByName } from './networks';
import { ProviderName } from '@/types/provider';

const getOtherSigners = (signers: SignerType[]): SignerType[] => {
  const otherSigners: SignerType[] = [];
  Object.values(SignerType).forEach(_signer => {
    if (!signers.includes(_signer)) otherSigners.push(_signer);
  });
  return otherSigners;
};

const coinType = (path: string) => /^m\/\d+'\/(\d+)'/.exec(path)?.[1];

// Fork: Bitcoin, Litecoin, Dogecoin and testnet share a signer type but not
// keys: a seed account belongs to the coin type in its path. Upstream showed
// Bitcoin's keys as LTC and DOGE addresses, which no other wallet would find.
export const isAccountOfCoin = (
  account: EnkryptAccount,
  basePath: string,
): boolean =>
  account.walletType !== WalletType.mnemonic ||
  coinType(account.basePath) === coinType(basePath);

export const getAccountsByNetworkName = async (
  networkName: NetworkNames,
): Promise<EnkryptAccount[]> => {
  const network = await getNetworkByName(networkName);

  if (!network) return [];

  const keyring = new PublicKeyRing();

  const accounts = await keyring.getAccounts(network.signer);

  return accounts.filter(account => {
    if (
      account.isHardware &&
      account.HWOptions !== undefined &&
      network.provider !== ProviderName.ethereum
    ) {
      return account.HWOptions.networkName === networkName;
    }
    if (network.provider === ProviderName.bitcoin)
      return isAccountOfCoin(account, network.basePath);
    return true;
  });
};

/** Fork: the accounts a connect popup can offer. Right after the first unlock
 * they are still being made, so this waits until there is one: a popup must
 * not connect a site to nothing. */
export const waitForAccounts = async (
  getAccounts: () => Promise<EnkryptAccount[]>,
  interval = 1000,
): Promise<EnkryptAccount[]> => {
  for (;;) {
    const accounts = await getAccounts();
    if (accounts.length) return accounts;
    await new Promise(resolve => setTimeout(resolve, interval));
  }
};
export const WAITING_FOR_ACCOUNT = 'Waiting for your account…';

export { getOtherSigners };
