// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { payments, Psbt, Transaction } from 'bitcoinjs-lib';
import { WalletType } from '@enkryptcom/types';
import networks from '../networks';
import { describePsbt } from '../libs/describe-psbt';
import type { BitcoinNetwork } from '../types/bitcoin-network';

vi.mock('webextension-polyfill', () => ({ default: {} }));

const { bitcoin, litecoin, dogecoin } = networks;
// the public keys of private keys 1 and 2
const own = Buffer.from(
  '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798',
  'hex',
);
const other = Buffer.from(
  '02c6047f9441ed7d6d3045406e95c07cd85c778e4b8cef3ca7abac09b95c709ee5',
  'hex',
);
const scriptOf = (net: BitcoinNetwork, pubkey: Buffer) =>
  payments[net.networkInfo.paymentType]({ network: net.networkInfo, pubkey })
    .output!;

/** A transaction that pays this script, and the coin it makes. */
const coin = (script: Buffer, value: number) => {
  const tx = new Transaction();
  tx.addInput(Buffer.alloc(32, 9), 0);
  tx.addOutput(script, value);
  return { tx, hash: tx.getId(), index: 0, script, value };
};
type Coin = ReturnType<typeof coin>;
const segwit = ({ hash, index, script, value }: Coin) => ({
  hash,
  index,
  witnessUtxo: { script, value },
});
const whole = ({ hash, index, tx }: Coin) => ({
  hash,
  index,
  nonWitnessUtxo: tx.toBuffer(),
});
const build = (
  net: BitcoinNetwork,
  inputs: any[],
  outputs: { script: Buffer; value: number }[],
) =>
  new Psbt({ network: net.networkInfo })
    .addInputs(inputs)
    .addOutputs(outputs)
    .toHex();
/** a node that knows these coins */
const nodeWith =
  (...coins: Coin[]) =>
  async (txid: string): Promise<any> => {
    const found = coins.find(({ hash }) => hash === txid);
    return found
      ? {
          outputs: [
            { pkscript: found.script.toString('hex'), value: found.value },
          ],
        }
      : null;
  };
const read = (
  net: BitcoinNetwork,
  psbt: string,
  getTransaction = nodeWith(),
  walletType = WalletType.mnemonic,
) =>
  describePsbt(psbt, {
    network: net,
    account: { address: `0x${own.toString('hex')}`, walletType },
    getTransaction,
  });

describe('PSBT description', () => {
  it('shows what leaves, what comes back and the fee', async () => {
    const mine = coin(scriptOf(bitcoin, own), 100_000);
    const shown = await read(
      bitcoin,
      build(
        bitcoin,
        [segwit(mine)],
        [
          { script: scriptOf(bitcoin, other), value: 60_000 },
          { script: scriptOf(bitcoin, own), value: 39_000 },
        ],
      ),
      nodeWith(mine),
    );
    expect(shown).toMatchObject({
      toSign: [0],
      spent: 61_000,
      fee: 1_000,
      change: 39_000,
      notices: [],
      refusal: undefined,
    });
    expect(shown.inputs).toEqual([
      {
        label: 'Yours',
        value: '0.001 BTC',
        note: bitcoin.displayAddress(own.toString('hex')),
      },
    ]);
    expect(shown.outputs.map(({ label, value }) => [label, value])).toEqual([
      ['To', '0.0006 BTC'],
      ['Back to you', '0.00039 BTC'],
    ]);
  });

  it.each([
    ['Litecoin', litecoin, 'ltc1', ' LTC'],
    ['Dogecoin', dogecoin, 'D', ' Doge'],
  ])('reads a %s one as such', async (_name, net, prefix, unit) => {
    const mine = coin(scriptOf(net, own), 100_000);
    const shown = await read(
      net,
      build(
        net,
        [whole(mine)],
        [
          { script: scriptOf(net, other), value: 50_000 },
          { script: scriptOf(net, own), value: 49_000 },
        ],
      ),
      nodeWith(mine),
    );
    expect(shown).toMatchObject({ change: 49_000, fee: 1_000, toSign: [0] });
    for (const { note, value } of [...shown.inputs, ...shown.outputs]) {
      expect(note!.startsWith(prefix)).toBe(true);
      expect(value.endsWith(unit)).toBe(true);
    }
  });

  it('keeps other people’s coins apart', async () => {
    const mine = coin(scriptOf(bitcoin, own), 10_000);
    const theirs = coin(scriptOf(bitcoin, other), 90_000);
    const shown = await read(
      bitcoin,
      build(
        bitcoin,
        [segwit(mine), segwit(theirs)],
        [{ script: scriptOf(bitcoin, own), value: 99_000 }],
      ),
      nodeWith(mine),
    );
    expect(shown).toMatchObject({ spent: -89_000, fee: 1_000, toSign: [0] });
    expect(shown.inputs.map(({ label }) => label)).toEqual([
      'Yours',
      "Someone else's",
    ]);
  });

  describe('coins at the key’s older addresses', () => {
    const net = bitcoin.networkInfo;
    const segwitScript = payments.p2wpkh({ pubkey: own, network: net });
    const nested = coin(
      payments.p2sh({ redeem: segwitScript, network: net }).output!,
      70_000,
    );
    const legacy = coin(
      payments.p2pkh({ pubkey: own, network: net }).output!,
      70_000,
    );
    const bare = coin(
      payments.p2pk({ pubkey: own, network: net }).output!,
      70_000,
    );

    it.each([
      ['1…', legacy, whole(legacy)],
      ['3…', nested, { ...segwit(nested), redeemScript: segwitScript.output! }],
      ['bare key', bare, whole(bare)],
    ])('count as yours: %s', async (_name, from, input) => {
      const shown = await read(
        bitcoin,
        build(
          bitcoin,
          [input],
          [{ script: scriptOf(bitcoin, other), value: 69_000 }],
        ),
        nodeWith(from),
      );
      expect(shown).toMatchObject({
        toSign: [0],
        spent: 70_000,
        fee: 1_000,
        notices: [],
        refusal: undefined,
      });
      expect(shown.inputs[0].label).toBe('Yours');
    });

    it('but not coins that take another key as well', async () => {
      const redeem = payments.p2ms({
        m: 1,
        pubkeys: [own, other],
        network: net,
      });
      const shared = coin(
        payments.p2wsh({ redeem, network: net }).output!,
        50_000,
      );
      const mine = coin(scriptOf(bitcoin, own), 10_000);
      const shown = await read(
        bitcoin,
        build(
          bitcoin,
          [segwit(mine), { ...segwit(shared), witnessScript: redeem.output! }],
          [{ script: scriptOf(bitcoin, other), value: 59_000 }],
        ),
        nodeWith(mine, shared),
      );
      expect(shown).toMatchObject({ toSign: [0, 1], spent: 10_000 });
      expect(shown.inputs.map(({ label }) => label)).toEqual([
        'Yours',
        'Shared',
      ]);
      expect(shown.notices[0].text).toContain('several keys');
    });
  });

  it('says when the fee can’t be known', async () => {
    const mine = coin(scriptOf(bitcoin, own), 10_000);
    const shown = await read(
      bitcoin,
      build(
        bitcoin,
        [segwit(mine), { hash: '22'.repeat(32), index: 1 }],
        [{ script: scriptOf(bitcoin, other), value: 9_000 }],
      ),
      nodeWith(mine),
    );
    expect(shown.fee).toBeUndefined();
    expect(shown.inputs[1]).toMatchObject({
      label: 'Unknown',
      value: 'Amount unknown',
    });
    expect(shown.notices[0].text).toContain('fee is unknown');
    expect(shown.refusal).toBeUndefined();
  });

  it('shows data and Taproot outputs', async () => {
    const mine = coin(scriptOf(bitcoin, own), 10_000);
    const taproot = Buffer.concat([Buffer.of(0x51, 32), other.subarray(1)]);
    const { outputs } = await read(
      bitcoin,
      build(
        bitcoin,
        [segwit(mine)],
        [
          { script: taproot, value: 5_000 },
          { script: Buffer.from('6a026869', 'hex'), value: 0 },
          { script: Buffer.from('51', 'hex'), value: 1 },
        ],
      ),
    );
    expect(outputs).toMatchObject([
      { label: 'To', note: expect.stringMatching(/^bc1p/) },
      { label: 'Data', note: '"hi"' },
      { label: 'To', note: 'Script 51' },
    ]);
  });

  it.each([
    [
      'nothing of this account’s',
      coin(scriptOf(bitcoin, other), 10_000),
      9_000,
      'nothing to sign',
    ],
    [
      'more out than in',
      coin(scriptOf(bitcoin, own), 10_000),
      11_000,
      'never be valid',
    ],
  ])('refuses %s', async (_name, from, value, reason) => {
    const shown = await read(
      bitcoin,
      build(
        bitcoin,
        [segwit(from)],
        [{ script: scriptOf(bitcoin, other), value }],
      ),
    );
    expect(shown.refusal).toContain(reason);
  });

  it('refuses a coin that comes with another transaction', async () => {
    const mine = coin(scriptOf(bitcoin, own), 10_000);
    const psbt = new Psbt({ network: bitcoin.networkInfo })
      .addInput({ hash: '22'.repeat(32), index: 0 })
      .addOutput({ script: scriptOf(bitcoin, other), value: 9_000 });
    psbt.data.inputs[0].nonWitnessUtxo = mine.tx.toBuffer();
    await expect(read(bitcoin, psbt.toHex())).rejects.toThrow(
      'wrong transaction',
    );
  });

  describe('coins on the network shown', () => {
    const onBitcoin = coin(scriptOf(bitcoin, own), 100_000);
    const psbt = build(
      bitcoin,
      [segwit(onBitcoin)],
      [{ script: scriptOf(bitcoin, other), value: 99_000 }],
    );
    const spent = async (txid: string) => {
      const tx = await nodeWith(onBitcoin)(txid);
      tx.outputs[0].spent = true;
      return tx;
    };

    it.each([
      ['unknown there', nodeWith(), "isn't on this network"],
      ['spent', spent, 'already spent'],
    ])(
      'an imported key signs for no coin that is %s',
      async (_name, node, reason) => {
        const imported = await read(litecoin, psbt, node, WalletType.privkey);
        expect(imported.refusal).toContain(reason);
        expect(imported.refusal).toContain('Litecoin');
        // a site may build on a transaction that isn't out yet
        const seed = await read(litecoin, psbt, node);
        expect(seed.refusal).toBeUndefined();
        expect(seed.notices[0].text).toContain(reason);
      },
    );

    it.each([
      ['amount', { ...onBitcoin, value: 5 }],
      ['script', { ...onBitcoin, script: scriptOf(bitcoin, other) }],
    ])(
      'nobody signs for a coin with another %s there',
      async (_name, found) => {
        for (const type of [WalletType.mnemonic, WalletType.privkey]) {
          const shown = await read(bitcoin, psbt, nodeWith(found), type);
          expect(shown.refusal).toContain('described differently');
        }
      },
    );

    it('an imported key signs for coins that are there', async () => {
      const shown = await read(
        bitcoin,
        psbt,
        nodeWith(onBitcoin),
        WalletType.privkey,
      );
      expect(shown).toMatchObject({ refusal: undefined, notices: [] });
    });

    it('can’t be shown for an imported key while the node is down', async () => {
      const down = () => Promise.reject(new Error('node is down'));
      await expect(
        read(bitcoin, psbt, down, WalletType.privkey),
      ).rejects.toThrow('node is down');
      expect((await read(bitcoin, psbt, down)).notices[0].text).toContain(
        "couldn't check",
      );
    });
  });
});
