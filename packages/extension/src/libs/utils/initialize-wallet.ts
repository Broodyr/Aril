import KeyRing from '@/libs/keyring/keyring';
import EthereumNetworks from '@/providers/ethereum/networks';
import PolkadotNetworks from '@/providers/polkadot/networks';
import BitcoinNetworks from '@/providers/bitcoin/networks';
import SolanaNetworks from '@/providers/solana/networks';
import { NetworkNames, WalletType } from '@enkryptcom/types';
import { getAccountsByNetworkName } from '@/libs/utils/accounts';
import BackupState from '../backup-state';
import type BitcoinAPI from '@/providers/bitcoin/libs/api';
import type { BitcoinNetwork } from '@/providers/bitcoin/types/bitcoin-network';
import { isHDAccountUsed } from '@/providers/bitcoin/libs/hd-account';
// Fork: on a new or restored wallet, add each further BIP-84/BIP-44 account that
// has history, stopping at the first unused one (BIP-44 account discovery). This
// waits at most BTC_DISCOVERY_TIMEOUT_MS in all so unlocking never hangs on the
// network; a failure only means fewer accounts, and "Add account" brings the
// rest back in order.
const BTC_DISCOVERY_TIMEOUT_MS = 20_000;
const discoverBTCAccounts = async (
  keyring: KeyRing,
  networks: BitcoinNetwork[],
) => {
  if (!networks.length) return;
  let timedOut = false;
  const discover = async (network: BitcoinNetwork) => {
    const api = (await network.api()) as BitcoinAPI;
    for (let n = 2; !timedOut; n++) {
      const next = await keyring.getNewAccount({
        basePath: network.basePath,
        signerType: network.signer[0],
      });
      if (!next.extendedPublicKey) return;
      const used = await isHDAccountUsed(
        next.extendedPublicKey,
        network.networkInfo,
        addresses => api.getAddressStats(addresses),
      );
      if (!used || timedOut) return;
      await keyring.saveNewAccount({
        basePath: network.basePath,
        name: `${network.name_long} Account ${n}`,
        signerType: network.signer[0],
        walletType: WalletType.mnemonic,
      });
    }
  };
  // one coin after the other: saving accounts in parallel would lose some
  const discoverAll = async () => {
    for (const network of networks)
      await discover(network).catch(e =>
        console.error(`${network.name_long} account discovery failed`, e),
      );
  };
  await Promise.race([
    discoverAll(),
    new Promise<void>(resolve =>
      setTimeout(() => {
        timedOut = true;
        resolve();
      }, BTC_DISCOVERY_TIMEOUT_MS),
    ),
  ]);
};

/** Fork: each coin's first account; true if it had to be created. */
const createBTCFamilyAccount = async (
  keyring: KeyRing,
  network: BitcoinNetwork,
): Promise<boolean> => {
  const accounts = await getAccountsByNetworkName(network.name as NetworkNames);
  if (
    accounts.some(
      acc => !acc.isTestWallet && acc.walletType === WalletType.mnemonic,
    )
  )
    return false;
  await keyring.saveNewAccount({
    basePath: network.basePath,
    name: `${network.name_long} Account 1`,
    signerType: network.signer[0],
    walletType: WalletType.mnemonic,
  });
  return true;
};

// Fork: one run at a time. Two unlocks in quick succession (Enter plus a
// click) used to run this twice, and both runs created accounts.
let initAccountsRun: Promise<void> | null = null;
export const initAccounts = (keyring: KeyRing): Promise<void> => {
  initAccountsRun ??= createMissingAccounts(keyring).finally(() => {
    initAccountsRun = null;
  });
  return initAccountsRun;
};

const createMissingAccounts = async (keyring: KeyRing) => {
  const secp256k1 = (
    await getAccountsByNetworkName(NetworkNames.Ethereum)
  ).filter(acc => !acc.isTestWallet);
  const sr25519 = (
    await getAccountsByNetworkName(NetworkNames.Polkadot)
  ).filter(acc => !acc.isTestWallet);
  const ed25519sol = (
    await getAccountsByNetworkName(NetworkNames.Solana)
  ).filter(acc => !acc.isTestWallet);
  if (secp256k1.length == 0)
    await keyring.saveNewAccount({
      basePath: EthereumNetworks.ethereum.basePath,
      name: 'EVM Account 1',
      signerType: EthereumNetworks.ethereum.signer[0],
      walletType: WalletType.mnemonic,
    });
  if (sr25519.length == 0)
    await keyring.saveNewAccount({
      basePath: PolkadotNetworks.polkadot.basePath,
      name: 'Substrate Account 1',
      signerType: PolkadotNetworks.polkadot.signer[0],
      walletType: WalletType.mnemonic,
    });
  const { bitcoin, litecoin, dogecoin, bitcoinTest } = BitcoinNetworks;
  const toDiscover: BitcoinNetwork[] = [];
  for (const network of [bitcoin, litecoin, dogecoin])
    if (await createBTCFamilyAccount(keyring, network))
      toDiscover.push(network);
  await createBTCFamilyAccount(keyring, bitcoinTest);
  await discoverBTCAccounts(keyring, toDiscover);
  if (ed25519sol.length == 0)
    await keyring.saveNewAccount({
      basePath: SolanaNetworks.solana.basePath,
      name: 'Solana Account 1',
      signerType: SolanaNetworks.solana.signer[0],
      walletType: WalletType.mnemonic,
    });
};
export const onboardInitializeWallets = async (options: {
  mnemonic: string;
  password: string;
  extraWord?: string;
}): Promise<{ backupsFound: boolean }> => {
  const kr = new KeyRing();
  const backupsState = new BackupState();
  const { mnemonic, password, extraWord } = options;
  await kr.init({ mnemonic, password, extraWord });
  try {
    await kr.unlock(password);
    const mainAccount = await kr.getNewAccount({
      basePath: EthereumNetworks.ethereum.basePath,
      signerType: EthereumNetworks.ethereum.signer[0],
    });
    const sigHash = backupsState.getListBackupMsgHash(mainAccount.publicKey);
    const signature = await kr.sign(sigHash as `0x${string}`, {
      basePath: EthereumNetworks.ethereum.basePath,
      signerType: EthereumNetworks.ethereum.signer[0],
      pathIndex: 0,
      walletType: WalletType.mnemonic,
    });
    const backups = await backupsState.listBackups({
      pubkey: mainAccount.publicKey,
      signature,
    });
    kr.lock();
    return { backupsFound: backups.length > 0 };
  } catch (e) {
    console.error(e);
    return { backupsFound: false };
  }
};
