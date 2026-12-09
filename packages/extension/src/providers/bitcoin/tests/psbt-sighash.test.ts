// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { Psbt, Transaction, payments, networks } from 'bitcoinjs-lib';
import { unsafeSighashInputs } from '../libs/psbt-sighash';

// Public keys only: nothing here signs.
const OURS = Buffer.from(
  '0330d54fd0dd420a6e5f8d3624f5f3482cae350f79d5f0753bf5beef9c2d91af3c',
  'hex',
);
const THEIRS = Buffer.from(
  '03e775fd51f0dfb8cd865d9ff1cca2a158cf651fe997fdc9fee9c1d3b5e995ea77',
  'hex',
);
const scriptOf = (pubkey: Buffer) =>
  payments.p2wpkh({ pubkey, network: networks.bitcoin }).output!;

const psbtWith = (
  inputs: { pubkey: Buffer; sighashType?: number; noUtxo?: boolean }[],
) => {
  const psbt = new Psbt({ network: networks.bitcoin });
  inputs.forEach(({ pubkey, sighashType, noUtxo }, index) =>
    psbt.addInput({
      hash: 'aa'.repeat(32),
      index,
      ...(noUtxo
        ? {}
        : { witnessUtxo: { script: scriptOf(pubkey), value: 10_000 } }),
      ...(sighashType === undefined ? {} : { sighashType }),
    }),
  );
  psbt.addOutput({ script: scriptOf(THEIRS), value: 9_000 });
  return psbt;
};

const NONE_ACP = Transaction.SIGHASH_NONE | Transaction.SIGHASH_ANYONECANPAY;
const SINGLE_ACP =
  Transaction.SIGHASH_SINGLE | Transaction.SIGHASH_ANYONECANPAY;

describe('unsafeSighashInputs', () => {
  it('accepts inputs with no sighash type or ALL', () => {
    const psbt = psbtWith([
      { pubkey: OURS },
      { pubkey: OURS, sighashType: Transaction.SIGHASH_ALL },
    ]);
    expect(unsafeSighashInputs(psbt, OURS)).toEqual([]);
  });

  it.each([
    ['NONE', Transaction.SIGHASH_NONE],
    ['SINGLE', Transaction.SIGHASH_SINGLE],
    [
      'ALL|ANYONECANPAY',
      Transaction.SIGHASH_ALL | Transaction.SIGHASH_ANYONECANPAY,
    ],
    ['NONE|ANYONECANPAY', NONE_ACP],
    ['SINGLE|ANYONECANPAY', SINGLE_ACP],
  ])('flags our input asking for %s', (_name, sighashType) => {
    const psbt = psbtWith([{ pubkey: OURS }, { pubkey: OURS, sighashType }]);
    expect(unsafeSighashInputs(psbt, OURS)).toEqual([1]);
  });

  it("ignores someone else's input, which we don't sign", () => {
    const psbt = psbtWith([
      { pubkey: THEIRS, sighashType: SINGLE_ACP },
      { pubkey: OURS },
    ]);
    expect(unsafeSighashInputs(psbt, OURS)).toEqual([]);
  });

  it("flags an input whose owner can't be told", () => {
    const psbt = psbtWith([
      { pubkey: OURS, sighashType: NONE_ACP, noUtxo: true },
    ]);
    expect(unsafeSighashInputs(psbt, OURS)).toEqual([0]);
  });

  it('survives a round trip through hex, as the popup receives it', () => {
    const psbt = Psbt.fromHex(
      psbtWith([{ pubkey: OURS, sighashType: NONE_ACP }]).toHex(),
    );
    expect(unsafeSighashInputs(psbt, OURS)).toEqual([0]);
  });
});
