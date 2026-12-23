import {
  allNetworks,
  base58Decode,
  checkAddressChecksum,
} from '@polkadot/util-crypto';
import type { SubstrateNetwork } from '../types/substrate-network';

// Fork: what may be typed as a recipient. polkadot-js also reads raw hex and
// short account numbers as addresses: a mistyped or cut-off one could then pay
// somebody.

const ACCOUNT_BYTES = 32;

/** The network number in an address; undefined if it isn't the address of an
 * account. */
export const prefixOf = (text: string): number | undefined => {
  try {
    const bytes = base58Decode(text);
    const [isValid, end, start, prefix] = checkAddressChecksum(bytes);
    return isValid && end - start === ACCOUNT_BYTES ? prefix : undefined;
  } catch {
    return undefined;
  }
};

export const isAccountAddress = (text: string): boolean =>
  prefixOf(text) !== undefined;

/** Why this can't be paid although other tools take it for an address. */
export const whyNotAddress = (text: string): string | undefined => {
  if (/^0x[0-9a-f]+$/i.test(text))
    return "This is a key in hex, not an address: a mistake in it can't be noticed. Ask for the address.";
  try {
    const [isValid] = checkAddressChecksum(base58Decode(text));
    return isValid
      ? 'This is a short account number, not an address. Ask for the full address.'
      : undefined;
  } catch {
    return undefined;
  }
};

/** What is unusual about paying this address on this network, if anything. */
export const foreignFormat = (
  address: string,
  network: Pick<SubstrateNetwork, 'prefix' | 'name_long' | 'displayAddress'>,
): string => {
  const prefix = prefixOf(address);
  if (prefix === undefined || prefix === network.prefix) return '';
  const known = allNetworks.find(n => n.prefix === prefix)?.displayName;
  // 42 is the format of no network in particular
  const whose =
    prefix === 42
      ? 'a general format'
      : `the format of ${known ?? 'another network'}`;
  return `${address} is written in ${whose}, not in that of ${network.name_long}. There the same key has the address ${network.displayAddress(address)}. If it belongs to an exchange, what you send can be lost.`;
};
