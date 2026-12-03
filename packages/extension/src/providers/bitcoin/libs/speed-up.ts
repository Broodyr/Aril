import { BTCAddressPath } from '@enkryptcom/types';
import { HaskoinTxType, HaskoinUnspentType } from '../types';
import { PaymentType } from '../types/bitcoin-network';
import { calculateSizeBasedOnType } from '../ui/libs/tx-size';
import { groupCoins, inputVBytes } from './tx-plan';

// Fork: replace a stuck send with the same coins at a higher fee (BIP-125). The
// recipient's amount only changes when nothing else can pay, and only after the
// user agreed to it.

const MAX_RBF_SEQUENCE = 0xfffffffd;
/** a replacement also pays for its own size at this rate, on top of the old fee */
const INCREMENTAL_RELAY_RATE = 1;
const P2WPKH_SCRIPT_BYTES = 22;

export interface OwnAddress {
  path: BTCAddressPath;
  publicKey: string;
}

export interface SpeedUpPlan {
  /** in the signer's format */
  inputs: {
    hash: string;
    index: number;
    witnessUtxo: { script: string; value: number };
    hdPath: BTCAddressPath;
    publicKey: string;
  }[];
  outputs: { address: string; value: number }[];
  fee: number;
  /** sats back to the sender; 0 means no change output */
  change: number;
  /** coins added because the original change couldn't pay */
  addedCoins: number;
  /** sats the recipient gets less than in the original */
  recipientReduction: number;
  /** a new change address was used, to mark after broadcast */
  newChangePath?: BTCAddressPath;
}

export type SpeedUpResult =
  | { plan: SpeedUpPlan; needsConsent?: false }
  /** only possible by paying less to the recipient, which they must agree to */
  | { plan: SpeedUpPlan; needsConsent: true }
  | { refused: string };

const isRefusal = (r: SpeedUpResult): r is { refused: string } =>
  'refused' in r;
export { isRefusal };

const vsizeOf = (inputCount: number, scriptBytes: number[]): number =>
  calculateSizeBasedOnType(inputCount, scriptBytes.length, PaymentType.P2WPKH) +
  scriptBytes.reduce((sum, b) => sum + b - P2WPKH_SCRIPT_BYTES, 0);

/** The transaction's fee rate in sat/vB. */
export const currentFeeRate = (tx: HaskoinTxType): number =>
  tx.fee / (tx.weight ? tx.weight / 4 : tx.size);

/** Why this transaction can't be replaced, if so. */
export const speedUpRefusal = (
  tx: HaskoinTxType,
  own: Map<string, OwnAddress>,
): string | null => {
  if (!tx.block.mempool) return 'This transaction is already confirmed.';
  if (!tx.inputs.some(i => (i.sequence ?? Infinity) <= MAX_RBF_SEQUENCE))
    return "This transaction can't be replaced: it doesn't signal RBF.";
  if (tx.inputs.some(i => !own.has(i.address) || i.output === undefined))
    return "Some coins in this transaction aren't from this account.";
  if (tx.outputs.some(o => !o.address))
    return "This transaction has an output the wallet can't rebuild.";
  if (tx.outputs.some(o => o.spent))
    return 'Another transaction already spends an output of this one. Replacing it would cancel that transaction.';
  return null;
};

const toSignerInputs = (tx: HaskoinTxType, own: Map<string, OwnAddress>) =>
  tx.inputs.map(i => ({
    hash: i.txid,
    index: i.output!,
    witnessUtxo: { script: i.pkscript, value: i.value },
    hdPath: own.get(i.address)!.path,
    publicKey: own.get(i.address)!.publicKey,
  }));

/** BIP-125: at the chosen rate, and beating the old fee by the new size. */
const replacementFee = (oldFee: number, vsize: number, feeRate: number) =>
  Math.max(
    Math.ceil(vsize * feeRate),
    oldFee + Math.ceil(vsize * INCREMENTAL_RELAY_RATE),
  );

/**
 * Replaces a send with one that pays the same coins back to the account. A
 * race, not a guarantee: the original can still confirm first.
 */
export const planCancel = (options: {
  tx: HaskoinTxType;
  own: Map<string, OwnAddress>;
  /** an address of this account */
  returnAddress: string;
  /** sat/vB */
  feeRate: number;
  dust: number;
}): SpeedUpResult => {
  const { tx, own, returnAddress, feeRate, dust } = options;
  const refusal = speedUpRefusal(tx, own);
  if (refusal) return { refused: refusal };
  const fee = replacementFee(
    tx.fee,
    vsizeOf(tx.inputs.length, [P2WPKH_SCRIPT_BYTES]),
    feeRate,
  );
  const inputTotal = tx.inputs.reduce((sum, i) => sum + i.value, 0);
  const amount = inputTotal - fee;
  if (amount < dust)
    return { refused: 'Not enough coins to pay this fee rate.' };
  return {
    plan: {
      inputs: toSignerInputs(tx, own),
      outputs: [{ address: returnAddress, value: amount }],
      fee,
      change: 0,
      addedCoins: 0,
      recipientReduction: 0,
    },
  };
};

/**
 * Confirmed coins a replacement may add, or null when they couldn't be loaded
 * or checked for runes and inscriptions. A stuck send can still be replaced then
 * with its own coins: only adding another coin needs the check.
 */
export const loadSpareCoins = async (
  tx: HaskoinTxType,
  getUTXOs: () => Promise<HaskoinUnspentType[]>,
): Promise<HaskoinUnspentType[] | null> => {
  const spentHere = new Set(tx.inputs.map(i => `${i.txid}:${i.output}`));
  return getUTXOs()
    .then(utxos =>
      utxos.filter(
        u => u.block?.height && !spentHere.has(`${u.txid}:${u.index}`),
      ),
    )
    .catch(() => null);
};

export const planSpeedUp = (options: {
  tx: HaskoinTxType;
  own: Map<string, OwnAddress>;
  /** confirmed coins of the account that this transaction doesn't spend */
  spareCoins: HaskoinUnspentType[];
  nextChange: { address: string; path?: BTCAddressPath };
  /** sat/vB */
  feeRate: number;
  dust: number;
  /** the user agreed that the recipient may get less */
  reduceRecipient?: boolean;
}): SpeedUpResult => {
  const { tx, own, nextChange, feeRate, dust } = options;
  const refusal = speedUpRefusal(tx, own);
  if (refusal) return { refused: refusal };

  const originalInputs = toSignerInputs(tx, own);
  const outputs = tx.outputs.map(o => ({
    address: o.address,
    value: o.value,
    scriptBytes: o.pkscript.length / 2,
  }));
  // A lone output is the payment, even to yourself.
  let changeIndex = -1;
  if (outputs.length > 1)
    outputs.forEach((o, i) => {
      if (own.has(o.address)) changeIndex = i;
    });
  const recipients = outputs.filter((_, i) => i !== changeIndex);
  const recipientTotal = recipients.reduce((sum, o) => sum + o.value, 0);
  const inputTotal = tx.inputs.reduce((sum, i) => sum + i.value, 0);
  const requiredFee = (vsize: number) => replacementFee(tx.fee, vsize, feeRate);
  const scripts = recipients.map(o => o.scriptBytes);

  // 1. The original change pays.
  if (changeIndex >= 0) {
    const fee = requiredFee(
      vsizeOf(
        tx.inputs.length,
        outputs.map(o => o.scriptBytes),
      ),
    );
    const change = inputTotal - recipientTotal - fee;
    if (change >= dust)
      return {
        plan: {
          inputs: originalInputs,
          outputs: outputs.map((o, i) => ({
            address: o.address,
            value: i === changeIndex ? change : o.value,
          })),
          fee,
          change,
          addedCoins: 0,
          recipientReduction: 0,
        },
      };
  }
  // 2. All of the leftover goes to the fee, without a change output.
  const noChangeFee = requiredFee(vsizeOf(tx.inputs.length, scripts));
  const leftover = inputTotal - recipientTotal;
  const recipientOutputs = recipients.map(({ address, value }) => ({
    address,
    value,
  }));
  if (leftover >= noChangeFee)
    return {
      plan: {
        inputs: originalInputs,
        outputs: recipientOutputs,
        fee: leftover,
        change: 0,
        addedCoins: 0,
        recipientReduction: 0,
      },
    };

  // 3. More confirmed coins pay, largest first, every coin of an address
  // together (see groupCoins).
  const changeAddress =
    changeIndex >= 0 ? outputs[changeIndex].address : nextChange.address;
  const newChangePath = changeIndex >= 0 ? undefined : nextChange.path;
  const signable = options.spareCoins.filter(c => c.hdPath && c.publicKey);
  const groups = groupCoins(
    signable,
    c => c.address,
    inputVBytes(PaymentType.P2WPKH) * feeRate,
  );
  const inputs = [...originalInputs];
  let total = inputTotal;
  for (const group of groups) {
    for (const coin of group.coins) {
      inputs.push({
        hash: coin.txid,
        index: coin.index,
        witnessUtxo: { script: coin.pkscript, value: coin.value },
        hdPath: coin.hdPath!,
        publicKey: coin.publicKey!,
      });
      total += coin.value;
    }
    const addedCoins = inputs.length - originalInputs.length;
    const fee = requiredFee(
      vsizeOf(inputs.length, [...scripts, P2WPKH_SCRIPT_BYTES]),
    );
    const change = total - recipientTotal - fee;
    if (change >= dust)
      return {
        plan: {
          inputs,
          outputs: [
            ...recipientOutputs,
            { address: changeAddress, value: change },
          ],
          fee,
          change,
          addedCoins,
          recipientReduction: 0,
          newChangePath,
        },
      };
    const left = total - recipientTotal;
    if (left >= requiredFee(vsizeOf(inputs.length, scripts)))
      return {
        plan: {
          inputs,
          outputs: recipientOutputs,
          fee: left,
          change: 0,
          addedCoins,
          recipientReduction: 0,
        },
      };
  }

  // 4. The recipient gets less, typically after Max. Only with one recipient,
  // where it's clear who pays.
  if (recipients.length === 1) {
    const amount = inputTotal - noChangeFee;
    if (amount >= dust) {
      const plan: SpeedUpPlan = {
        inputs: originalInputs,
        outputs: [{ address: recipients[0].address, value: amount }],
        fee: noChangeFee,
        change: 0,
        addedCoins: 0,
        recipientReduction: recipients[0].value - amount,
      };
      return options.reduceRecipient ? { plan } : { plan, needsConsent: true };
    }
  }
  return { refused: 'Not enough coins to pay this fee rate.' };
};
