/**
 * Fork: reads the contract calls this wallet explains. A call is only read if
 * its arguments are encoded exactly as the standard says: a node would run
 * other bytes too, but then what is shown and what runs could differ. Bytes
 * after the arguments don't count: the standard's contracts ignore them, and
 * sites put tags there to track where a transaction came from.
 */
import { has } from 'lodash';

type Word = 'address' | 'bool' | `uint${number}`;
const LAYOUTS = {
  '0xa9059cbb': {
    kind: 'transfer',
    signature: 'transfer(address,uint256)',
    fields: { to: 'address', amount: 'uint256' },
  },
  '0x23b872dd': {
    kind: 'transferFrom',
    signature: 'transferFrom(address,address,uint256)',
    fields: { from: 'address', to: 'address', amount: 'uint256' },
  },
  '0x095ea7b3': {
    kind: 'approve',
    signature: 'approve(address,uint256)',
    fields: { spender: 'address', amount: 'uint256' },
  },
  '0x39509351': {
    kind: 'increaseAllowance',
    signature: 'increaseAllowance(address,uint256)',
    fields: { spender: 'address', amount: 'uint256' },
  },
  '0xa22cb465': {
    kind: 'setApprovalForAll',
    signature: 'setApprovalForAll(address,bool)',
    fields: { spender: 'address', isApproved: 'bool' },
  },
  '0x87517c45': {
    kind: 'permit2Approve',
    signature: 'approve(address,address,uint160,uint48)',
    fields: {
      token: 'address',
      spender: 'address',
      amount: 'uint160',
      expiration: 'uint48',
    },
  },
} as const satisfies Record<
  string,
  { kind: string; signature: string; fields: Record<string, Word> }
>;

type Layout = (typeof LAYOUTS)[keyof typeof LAYOUTS];
type Value<W> = W extends 'address'
  ? string
  : W extends 'bool'
    ? boolean
    : bigint;
type KnownCall<L = Layout> = L extends Layout
  ? {
      kind: L['kind'];
      signature: string;
      /** what comes after the arguments */
      extra?: string;
    } & {
      [F in keyof L['fields']]: Value<L['fields'][F]>;
    }
  : never;

export type ContractCall =
  | KnownCall
  /** no data: a plain send */
  | { kind: 'none' }
  | { kind: 'unknown'; selector: string }
  /** a call listed above, encoded in a way the standard doesn't allow */
  | { kind: 'malformed'; signature: string };

const WORD = 64;

const readWord = (type: Word, word: string): string | boolean | bigint => {
  const value = BigInt(`0x${word}`);
  const bits =
    type === 'address' ? 160 : type === 'bool' ? 1 : Number(type.slice(4));
  if (value >> BigInt(bits)) throw new Error('padding');
  if (type === 'address') return `0x${word.slice(-40)}`;
  return type === 'bool' ? value === 1n : value;
};

export const decodeCall = (data: string): ContractCall => {
  const hex = data.toLowerCase();
  if (hex === '' || hex === '0x') return { kind: 'none' };
  const selector = hex.slice(0, 10);
  const layout = has(LAYOUTS, [selector])
    ? LAYOUTS[selector as keyof typeof LAYOUTS]
    : undefined;
  if (!layout) return { kind: 'unknown', selector };
  const { kind, signature, fields } = layout;
  const args = hex.slice(10);
  const types = Object.entries(fields) as [string, Word][];
  const size = types.length * WORD;
  if (args.length < size || !/^([0-9a-f]{2})*$/.test(args))
    return { kind: 'malformed', signature };
  try {
    return {
      kind,
      signature,
      ...Object.fromEntries(
        types.map(([name, type], i) => [
          name,
          readWord(type, args.slice(i * WORD, (i + 1) * WORD)),
        ]),
      ),
      ...(args.length > size && { extra: `0x${args.slice(size)}` }),
    } as KnownCall;
  } catch {
    return { kind: 'malformed', signature };
  }
};

/**
 * An allowance no real balance reaches: 2^128 is over 10^20 whole tokens of 18
 * decimals. Some tokens store allowances in 96 bits; that maximum counts too.
 */
export const isUnlimited = (amount: bigint): boolean =>
  amount >= 2n ** 128n - 1n || amount === 2n ** 96n - 1n;
