import { address, payments, Psbt, Transaction } from 'bitcoinjs-lib';
import { EnkryptAccount, WalletType } from '@enkryptcom/types';
import { fromBase, hexToBuffer } from '@enkryptcom/utils';
import { BigNumber } from 'bignumber.js';
import { describeText } from '@/libs/signing/text';
import { DetailRow, Notice } from '@/libs/signing/types';
import type { HaskoinTxType } from '../types';
import type { BitcoinNetwork } from '../types/bitcoin-network';
import { UNSAFE_SIGHASH_MESSAGE, unsafeSighashInputs } from './psbt-sighash';

export interface PsbtDescription {
  /** what gets signed */
  psbt: Psbt;
  /** the inputs this account signs */
  toSign: number[];
  /**
   * What the account ends up with less, the fee included; below 0 it gains.
   */
  spent: number;
  /** undefined when the value of an input is missing */
  fee?: number;
  /** goes back to the address whose key signing publishes */
  change: number;
  inputs: DetailRow[];
  outputs: DetailRow[];
  notices: Notice[];
  /** why this can't be signed */
  refusal?: string;
}

interface Context {
  network: Pick<
    BitcoinNetwork,
    'name_long' | 'networkInfo' | 'decimals' | 'currencyName'
  >;
  account: Pick<EnkryptAccount, 'address' | 'walletType'>;
  getTransaction: (txid: string) => Promise<HaskoinTxType | null>;
}

interface Input {
  index: number;
  txid: string;
  output: number;
  script?: Buffer;
  value?: number;
  isOwn: boolean;
}

const readInput = (psbt: Psbt, index: number, own: Buffer): Input => {
  const { hash, index: output } = psbt.txInputs[index];
  const { witnessUtxo, nonWitnessUtxo } = psbt.data.inputs[index];
  const txid = Buffer.from(hash).reverse().toString('hex');
  let spent: { script: Buffer; value: number } | undefined = witnessUtxo;
  if (nonWitnessUtxo) {
    const previous = Transaction.fromBuffer(nonWitnessUtxo);
    const coin = previous.outs[output];
    if (previous.getId() !== txid || !coin)
      throw new Error(`Input ${index + 1} comes with the wrong transaction`);
    if (
      witnessUtxo &&
      (witnessUtxo.value !== coin.value ||
        !witnessUtxo.script.equals(coin.script))
    )
      throw new Error(`Input ${index + 1} is described in two ways`);
    spent = coin as { script: Buffer; value: number };
  }
  return {
    index,
    txid,
    output,
    script: spent?.script,
    value: spent?.value,
    isOwn: !!spent?.script.equals(own),
  };
};

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

/** undefined: found; otherwise what is wrong with it */
const checkCoin = async (
  { txid, output, value, script }: Input,
  getTransaction: Context['getTransaction'],
): Promise<string | undefined> => {
  const coin = (await getTransaction(txid))?.outputs[output];
  if (!coin) return "isn't on this network";
  if (
    coin.value !== value ||
    coin.pkscript.toLowerCase() !== script!.toString('hex')
  )
    return 'is described differently from what is on this network';
  return coin.spent ? 'is already spent' : undefined;
};

/** Fork: what a PSBT does, read with the network it is signed under. */
export const describePsbt = async (
  psbtHex: string,
  { network, account, getTransaction }: Context,
): Promise<PsbtDescription> => {
  const { networkInfo } = network;
  const psbt = Psbt.fromHex(psbtHex, { network: networkInfo });
  const pubkey = hexToBuffer(account.address);
  const { output: ownScript } = payments[networkInfo.paymentType]({
    network: networkInfo,
    pubkey,
  });
  const addressOf = (script: Buffer): string | undefined => {
    try {
      // the library only reads Taproot scripts with a curve library loaded
      return script.length === 34 && script[0] === 0x51 && script[1] === 32
        ? address.toBech32(script.subarray(2), 1, networkInfo.bech32)
        : address.fromOutputScript(script, networkInfo);
    } catch {
      return undefined;
    }
  };
  const format = (value: number) =>
    `${new BigNumber(fromBase(value.toString(), network.decimals)).toFormat()} ${network.currencyName}`;

  const inputs = psbt.txInputs.map((_, i) => readInput(psbt, i, ownScript!));
  // scripts of several keys name this one too
  const toSign = inputs
    .filter(({ index, script }) => {
      if (!script) return false;
      try {
        return psbt.inputHasPubkey(index, pubkey);
      } catch {
        return false;
      }
    })
    .map(({ index }) => index);
  const outputs = psbt.txOutputs.map(({ script, value }) => ({
    script,
    value,
    isOwn: script.equals(ownScript!),
    recipient: addressOf(script),
  }));

  const ownInputs = inputs.filter(({ isOwn }) => isOwn);
  const totalIn = inputs.every(({ value }) => value !== undefined)
    ? sum(inputs.map(({ value }) => value!))
    : undefined;
  const totalOut = sum(outputs.map(({ value }) => value));
  const change = sum(outputs.filter(o => o.isOwn).map(({ value }) => value));
  const fee = totalIn === undefined ? undefined : totalIn - totalOut;
  const isShared = toSign.length > ownInputs.length;

  const notices: Notice[] = [];
  let refusal: string | undefined;
  if (unsafeSighashInputs(psbt, pubkey).length)
    refusal = UNSAFE_SIGHASH_MESSAGE;
  else if (!toSign.length)
    refusal =
      "None of these inputs is this account's, so there is nothing to sign.";
  else if (fee !== undefined && fee < 0)
    refusal = 'This pays out more than it takes in, so it can never be valid.';
  if (isShared)
    notices.push({
      level: 'warning',
      text: "This also signs an input that several keys control, yours among them. It isn't counted as yours below.",
    });
  if (fee === undefined)
    notices.push({
      level: 'warning',
      text: "The site didn't say how much some inputs hold, so the fee is unknown.",
    });

  if (!refusal) {
    // An imported key is the same on every Bitcoin-type network, and nothing
    // in a PSBT says which one it is for: only the coins it spends do.
    const isImported = account.walletType !== WalletType.mnemonic;
    const signed = inputs.filter(({ index }) => toSign.includes(index));
    const known = new Map<string, Promise<HaskoinTxType | null>>();
    const lookUp = (txid: string) => {
      if (!known.has(txid)) known.set(txid, getTransaction(txid));
      return known.get(txid)!;
    };
    try {
      const problems = await Promise.all(
        signed.map(async input => {
          const problem = await checkCoin(input, lookUp);
          return problem && `Input ${input.index + 1} ${problem}.`;
        }),
      );
      const found = problems.filter(Boolean).join(' ');
      if (found && isImported)
        refusal = `${found} This account's key is imported, so it is the same on every Bitcoin-type network: only coins that exist on ${network.name_long} can be signed for.`;
      else if (found)
        notices.push({
          level: 'info',
          text: `${found} That can happen right after another transaction; otherwise this one won't go through.`,
        });
    } catch (e) {
      if (isImported) throw e;
      console.error(e);
      notices.push({
        level: 'info',
        text: "The wallet couldn't check that these coins exist.",
      });
    }
  }

  return {
    psbt,
    toSign,
    spent: sum(ownInputs.map(({ value }) => value!)) - change,
    fee,
    change,
    inputs: inputs.map(({ index, script, value, isOwn, txid, output }) => ({
      label: isOwn
        ? 'Yours'
        : toSign.includes(index)
          ? 'Shared'
          : script
            ? "Someone else's"
            : 'Unknown',
      value: value === undefined ? 'Amount unknown' : format(value),
      note: (script && addressOf(script)) ?? `Coin ${txid}:${output}`,
    })),
    outputs: outputs.map(({ script, value, isOwn, recipient }) => {
      const isData = script[0] === 0x6a;
      return {
        label: isOwn ? 'Back to you' : isData ? 'Data' : 'To',
        value: format(value),
        note:
          recipient ?? (isData ? readData(script) : `Script ${hex(script)}`),
      };
    }),
    notices,
    refusal,
  };
};

const hex = (bytes: Buffer) => bytes.toString('hex');

/** The text or bytes an OP_RETURN output carries. */
const readData = (script: Buffer): string => {
  const length = script[1];
  const isPlainPush = length <= 75 && script.length === length + 2;
  if (!isPlainPush) return hex(script);
  const { text, isReadable } = describeText(script.subarray(2));
  return isReadable ? `"${text}"` : text;
};
