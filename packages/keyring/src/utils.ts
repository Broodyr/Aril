import { BTCAddressPath, SignerType } from "@enkryptcom/types";

// Fork: a BTC-family base path that stops at the coin type (m/84'/0', Dogecoin's
// m/44'/3') makes each account index a full BIP-84 or BIP-44 account:
// m/84'/0'/<index>'/<change>/<i>.
export const isBTCAccountBasePath = (
  basePath: string,
  type: SignerType,
): boolean =>
  type === SignerType.secp256k1btc && /^m\/(84|44)'\/\d+'$/.test(basePath);

export const pathParser = (
  basePath: string,
  index: number,
  type: SignerType,
  addressPath?: BTCAddressPath,
): string => {
  if (isBTCAccountBasePath(basePath, type)) {
    const { change, index: addressIndex } = addressPath ?? {
      change: 0,
      index: 0,
    };
    if (
      (change !== 0 && change !== 1) ||
      !Number.isInteger(addressIndex) ||
      addressIndex < 0 ||
      addressIndex >= 2 ** 31
    )
      throw new Error("Invalid BTC address path");
    return `${basePath}/${index}'/${change}/${addressIndex}`;
  }
  if (
    [SignerType.ecdsa, SignerType.ed25519, SignerType.sr25519].includes(type) &&
    basePath === "//"
  ) {
    return index === 0 ? "" : `//${--index}`; // polkadotjs extension use "" for 0 index/root
  }
  if (type === SignerType.ed25519sol) {
    return `${basePath}/${index}'/0`; // Solana uses hardened paths
  }
  if (type === SignerType.ed25519mas) {
    return `${basePath}/${index}'/0'`; // Massa uses hardened paths with BIP-44 coin type 632
  }
  return `${basePath}/${index}`;
};
