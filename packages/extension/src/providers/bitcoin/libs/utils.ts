import { BitcoinNetworkInfo, HaskoinUnspentType } from '../types';
import { address as BTCAddress } from '@/providers/bitcoin/libs/bitcoinjs';
import { PaymentType } from '../types/bitcoin-network';
import { BTCTxInfo } from '../ui/types';

/**
 * Fork: the newest SegWit type whose spending rules are in force, which is
 * Taproot (bc1p). Coins sent to a later one can be taken by anyone until it has
 * rules. BIP 360 plans to use 2 (bc1z); raise this once it is active.
 */
const NEWEST_SEGWIT = 1;

type AddressRules = Pick<BitcoinNetworkInfo, 'bech32' | 'paymentType'>;

/** Why coins sent to this address could be taken by anyone, if they could. */
const unsafeSegwit = (
  address: string,
  { bech32, paymentType }: AddressRules,
): string | undefined => {
  let found: ReturnType<typeof BTCAddress.fromBech32>;
  try {
    found = BTCAddress.fromBech32(address);
  } catch {
    return undefined;
  }
  const { prefix, version, data } = found;
  if (prefix !== bech32 || version > 16) return undefined;
  if (paymentType === PaymentType.P2PKH)
    return 'This coin has no addresses of this type: anyone could take what is sent there.';
  // Taproot's rules are only about programs of 32 bytes
  if (version > NEWEST_SEGWIT || (version === 1 && data.length !== 32)) {
    const start = address.toLowerCase().slice(0, bech32.length + 2);
    return `Addresses that start with ${start} like this one have no spending rules yet, so anyone could take what is sent there. Ask for one that starts with ${bech32}1q or ${bech32}1p.`;
  }
  return undefined;
};

const isAddress = (address: string, network: BitcoinNetworkInfo): boolean => {
  if (unsafeSegwit(address, network)) return false;
  try {
    BTCAddress.toOutputScript(address, network);
    return true;
  } catch {
    return false;
  }
};

/** Bytes of the script an address stands for, or undefined if it is none. */
const scriptBytesOf = (
  address: string | null,
  network: BitcoinNetworkInfo,
): number | undefined =>
  address && isAddress(address, network)
    ? BTCAddress.toOutputScript(address, network).length
    : undefined;

const getTxInfo = (utxos: HaskoinUnspentType[]): BTCTxInfo => {
  const txInfo: BTCTxInfo = {
    inputs: [],
    outputs: [],
  };
  utxos.forEach(u => {
    txInfo.inputs.push({
      hash: u.txid,
      index: u.index,
      raw: u.raw,
      witnessUtxo: {
        script: u.pkscript,
        value: u.value,
      },
      hdPath: u.hdPath,
      publicKey: u.publicKey,
    });
  });

  return txInfo;
};

export { isAddress, unsafeSegwit, scriptBytesOf, getTxInfo };
