// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { BitcoinSigner } from '@enkryptcom/signer-bitcoin';
import bitcoinNetworks from '../networks';

// Official BIP-84 test vectors:
// https://github.com/bitcoin/bips/blob/master/bip-0084.mediawiki#test-vectors
const MNEMONIC = {
  mnemonic:
    'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',
};

describe('Fork BTC derivation follows BIP-84', () => {
  const signer = new BitcoinSigner();
  const bitcoin = bitcoinNetworks.bitcoin;

  it('uses the standard receive path', () => {
    expect(bitcoin.basePath).toBe("m/84'/0'/0'/0");
    expect(bitcoinNetworks.bitcoinTest.basePath).toBe("m/84'/1'/0'/0");
  });

  it('account 0 matches the first receive address', async () => {
    const key = await signer.generate(MNEMONIC, `${bitcoin.basePath}/0`);
    expect(bitcoin.displayAddress(key.address!)).toBe(
      'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu',
    );
  });

  it('account 1 matches the second receive address', async () => {
    const key = await signer.generate(MNEMONIC, `${bitcoin.basePath}/1`);
    expect(bitcoin.displayAddress(key.address!)).toBe(
      'bc1qnjg0jd8228aq7egyzacy8cys3knf9xvrerkf9g',
    );
  });
});
