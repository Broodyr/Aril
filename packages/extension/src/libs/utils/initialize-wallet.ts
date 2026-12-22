import type KeyRing from '@/libs/keyring/keyring';
import EthereumNetworks from '@/providers/ethereum/networks';
import PolkadotNetworks from '@/providers/polkadot/networks';
import BitcoinNetworks from '@/providers/bitcoin/networks';
import SolanaNetworks from '@/providers/solana/networks';
import { NetworkNames, WalletType } from '@enkryptcom/types';
import { getAccountsByNetworkName } from '@/libs/utils/accounts';
import type { BaseNetwork } from '@/types/base-network';
import type BitcoinAPI from '@/providers/bitcoin/libs/api';
import type { BitcoinNetwork } from '@/providers/bitcoin/types/bitcoin-network';
import { isHDAccountUsed } from '@/providers/bitcoin/libs/hd-account';

// Fork: on a new or restored wallet, add each further BIP-84/BIP-44 account that
// has history, stopping at the first unused one (BIP-44 account discovery). The
// coins are scanned side by side, and nothing waits for them. One that fails or
// takes too long only means fewer accounts: "Add account" brings the rest back
// in order.
const BTC_DISCOVERY_TIMEOUT_MS = 60_000;

/** Returns whether it added any. */
const discoverAccounts = async (
  keyring: KeyRing,
  network: BitcoinNetwork,
): Promise<boolean> => {
  const key = { basePath: network.basePath, signerType: network.signer[0] };
  let found = false;
  let timedOut = false;
  const discover = async () => {
    const api = (await network.api()) as BitcoinAPI;
    while (!timedOut) {
      const next = await keyring.getNewAccount(key);
      if (!next.extendedPublicKey) return;
      const used = await isHDAccountUsed(
        next.extendedPublicKey,
        network.networkInfo,
        addresses => api.getAddressStats(addresses),
      );
      if (!used || timedOut) return;
      // someone may have added this one by hand meanwhile
      const { pathIndex } = await keyring.getNewAccount(key);
      if (pathIndex !== next.pathIndex) continue;
      await keyring.saveNewAccount({
        ...key,
        name: `${network.name_long} Account ${pathIndex + 1}`,
        walletType: WalletType.mnemonic,
      });
      found = true;
    }
  };
  let timer: ReturnType<typeof setTimeout>;
  await Promise.race([
    discover().catch(e =>
      console.error(`${network.name_long} account discovery failed`, e),
    ),
    new Promise<void>(resolve => {
      timer = setTimeout(resolve, BTC_DISCOVERY_TIMEOUT_MS);
    }),
  ]);
  clearTimeout(timer!);
  timedOut = true;
  return found;
};

let discovery: Promise<boolean> | null = null;

/** Waits for the scan under way, if there is one; true if it added accounts. */
export const waitForFoundAccounts = async (): Promise<boolean> =>
  (await discovery) ?? false;

/** A chain's first account; true if it had to be created. */
const createFirstAccount = async (
  keyring: KeyRing,
  network: BaseNetwork,
  name: string,
  isIt: (account: { walletType: WalletType }) => boolean = () => true,
): Promise<boolean> => {
  const accounts = await getAccountsByNetworkName(network.name as NetworkNames);
  if (accounts.some(acc => !acc.isTestWallet && isIt(acc))) return false;
  await keyring.saveNewAccount({
    basePath: network.basePath,
    name: `${name} Account 1`,
    signerType: network.signer[0],
    walletType: WalletType.mnemonic,
  });
  return true;
};

const createMissingAccounts = async (keyring: KeyRing) => {
  // one that fails doesn't keep the others from being made
  const create = (...args: Parameters<typeof createFirstAccount>) =>
    createFirstAccount(...args).catch(e => {
      console.error(`Could not create the first ${args[2]} account`, e);
      return false;
    });
  await create(keyring, EthereumNetworks.ethereum, 'EVM');
  await create(keyring, PolkadotNetworks.polkadot, 'Substrate');
  await create(keyring, SolanaNetworks.solana, 'Solana');
  const { bitcoin, litecoin, dogecoin, bitcoinTest } = BitcoinNetworks;
  const isSeedAccount = (account: { walletType: WalletType }) =>
    account.walletType === WalletType.mnemonic;
  const isNew = new Map<BitcoinNetwork, boolean>();
  for (const network of [bitcoin, litecoin, dogecoin, bitcoinTest])
    isNew.set(
      network,
      await create(keyring, network, network.name_long, isSeedAccount),
    );
  const toDiscover = [bitcoin, litecoin, dogecoin].filter(n => isNew.get(n));
  if (!toDiscover.length) return;
  const scan = Promise.all(
    toDiscover.map(network => discoverAccounts(keyring, network)),
  ).then(found => found.includes(true));
  discovery = scan;
  scan.finally(() => {
    if (discovery === scan) discovery = null;
  });
};

// Fork: one run at a time. Two unlocks in quick succession (Enter plus a
// click) used to run this twice, and both runs created accounts.
let initAccountsRun: Promise<void> | null = null;

/** Creates every chain's first account, if it isn't there, and starts the scan
 * for more without waiting for it. */
export const initAccounts = (keyring: KeyRing): Promise<void> => {
  initAccountsRun ??= createMissingAccounts(keyring).finally(() => {
    initAccountsRun = null;
  });
  return initAccountsRun;
};
