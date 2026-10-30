import KeyRing from '@/libs/keyring/keyring';
import EthereumNetworks from '@/providers/ethereum/networks';
import PolkadotNetworks from '@/providers/polkadot/networks';
import BitcoinNetworks from '@/providers/bitcoin/networks';
import SolanaNetworks from '@/providers/solana/networks';
import KadenaNetworks from '@/providers/kadena/networks';
import MassaNetworks from '@/providers/massa/networks';
import { NetworkNames, WalletType } from '@enkryptcom/types';
import { getAccountsByNetworkName } from '@/libs/utils/accounts';
import BackupState from '../backup-state';
import type BitcoinAPI from '@/providers/bitcoin/libs/api';
import { isHDAccountUsed } from '@/providers/bitcoin/libs/hd-account';
// Fork: on a new or restored wallet, add each further BIP-84 account that has
// history, stopping at the first unused one (BIP-44 account discovery). This
// waits at most BTC_DISCOVERY_TIMEOUT_MS so unlocking never hangs on the
// network; a failure only means fewer accounts, and "Add account" brings the
// rest back in order.
const BTC_DISCOVERY_TIMEOUT_MS = 20_000;
const discoverBTCAccounts = async (keyring: KeyRing) => {
  const network = BitcoinNetworks.bitcoin;
  const api = (await network.api()) as BitcoinAPI;
  let timedOut = false;
  const discover = async () => {
    for (let n = 2; ; n++) {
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
        name: `Bitcoin Account ${n}`,
        signerType: network.signer[0],
        walletType: WalletType.mnemonic,
      });
    }
  };
  await Promise.race([
    discover().catch(e => console.error('BTC account discovery failed', e)),
    new Promise<void>(resolve =>
      setTimeout(() => {
        timedOut = true;
        resolve();
      }, BTC_DISCOVERY_TIMEOUT_MS),
    ),
  ]);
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
  const secp256k1btc = (
    await getAccountsByNetworkName(NetworkNames.Bitcoin)
  ).filter(acc => !acc.isTestWallet);
  const secp256k1 = (
    await getAccountsByNetworkName(NetworkNames.Ethereum)
  ).filter(acc => !acc.isTestWallet);
  const sr25519 = (
    await getAccountsByNetworkName(NetworkNames.Polkadot)
  ).filter(acc => !acc.isTestWallet);
  const ed25519kda = (
    await getAccountsByNetworkName(NetworkNames.Kadena)
  ).filter(acc => !acc.isTestWallet);
  const ed25519sol = (
    await getAccountsByNetworkName(NetworkNames.Solana)
  ).filter(acc => !acc.isTestWallet);
  const ed25519massa = (
    await getAccountsByNetworkName(NetworkNames.Massa)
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
  if (secp256k1btc.length == 0) {
    await keyring.saveNewAccount({
      basePath: BitcoinNetworks.bitcoin.basePath,
      name: 'Bitcoin Account 1',
      signerType: BitcoinNetworks.bitcoin.signer[0],
      walletType: WalletType.mnemonic,
    });
    await discoverBTCAccounts(keyring);
  }
  if (ed25519kda.length == 0)
    await keyring.saveNewAccount({
      basePath: KadenaNetworks.kadena.basePath,
      name: 'Kadena Account 1',
      signerType: KadenaNetworks.kadena.signer[0],
      walletType: WalletType.mnemonic,
    });
  if (ed25519sol.length == 0)
    await keyring.saveNewAccount({
      basePath: SolanaNetworks.solana.basePath,
      name: 'Solana Account 1',
      signerType: SolanaNetworks.solana.signer[0],
      walletType: WalletType.mnemonic,
    });
  if (ed25519massa.length == 0)
    await keyring.saveNewAccount({
      basePath: MassaNetworks.Massa.basePath,
      name: 'Massa Account 1',
      signerType: MassaNetworks.Massa.signer[0],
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
