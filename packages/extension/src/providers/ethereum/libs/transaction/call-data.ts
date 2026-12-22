import { asText, isHexBytes } from '@/libs/dapp-gate/params';
import { EthereumTransaction } from './types';

const ADDRESS = /^0x[0-9a-f]{40}$/i;
const isGiven = (value: unknown) =>
  value !== undefined && value !== null && value !== '';

/**
 * Fork: a site's transaction with only the fields that get signed, in one
 * form. Sites put the call data in `data`, in `input` or in both; two that
 * differ can't both be meant.
 */
export const readTransaction = (
  tx: EthereumTransaction & { input?: unknown },
): EthereumTransaction => {
  asText(tx.from, 'from');
  const { input, ...rest } = tx;
  const given = [tx.data, input].filter(isGiven);
  if (given.some(value => !isHexBytes(value))) throw new Error('data');
  const [data = '0x', other = data] = given as `0x${string}`[];
  if (data.toLowerCase() !== other.toLowerCase())
    throw new Error('data and input differ');

  // no recipient: a contract creation
  const to = tx.to && (tx.to as string) !== '0x' ? tx.to : undefined;
  if (to !== undefined && !ADDRESS.test(to)) throw new Error('to');
  if (!to && data === '0x') throw new Error('neither to nor data');

  const quantities = Object.fromEntries(
    (['value', 'nonce', 'gas', 'gasLimit'] as const)
      .filter(name => isGiven(tx[name]))
      .map(name => [name, readQuantity(tx[name], name)]),
  );
  return {
    ...rest,
    value: undefined,
    nonce: undefined,
    gas: undefined,
    gasLimit: undefined,
    ...quantities,
    data,
    to,
  };
};

const readQuantity = (value: unknown, name: string): `0x${string}` => {
  const isQuantity =
    typeof value === 'number'
      ? Number.isSafeInteger(value) && value >= 0
      : typeof value === 'string' && /^0x[0-9a-f]*$/i.test(value);
  if (!isQuantity) throw new Error(name);
  const amount = value === '0x' ? 0n : BigInt(value as string | number);
  return `0x${amount.toString(16)}`;
};
