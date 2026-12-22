import { bufferToHex } from '@enkryptcom/utils';

// Readers for what pages send. Each throws on anything else.

export const asList = (value: unknown, atLeast = 0): unknown[] => {
  const list = value ?? [];
  if (!Array.isArray(list)) throw new Error('not a list');
  if (list.length < atLeast) throw new Error('not enough params');
  return list;
};

export const asText = (value: unknown, name: string): string => {
  if (typeof value !== 'string' || !value) throw new Error(name);
  return value;
};

export const asObject = <T extends object>(value: unknown, name: string): T => {
  if (typeof value !== 'object' || !value || Array.isArray(value))
    throw new Error(name);
  return value as T;
};

const WHOLE_BYTES = /^0x([0-9a-f]{2})*$/i;
const HEX_DIGITS = /^0x[0-9a-f]*$/i;

export const isHexBytes = (value: unknown): value is `0x${string}` =>
  typeof value === 'string' && WHOLE_BYTES.test(value);

/** A message to sign as hex: hex as it is, any other text as its bytes.
 * Refuses hex with half a byte, which readers disagree about. */
export const toMessageHex = (value: unknown): string => {
  if (typeof value !== 'string') throw new Error('message');
  if (isHexBytes(value)) return value;
  if (HEX_DIGITS.test(value)) throw new Error('malformed hex');
  return bufferToHex(Buffer.from(value, 'utf8'));
};
