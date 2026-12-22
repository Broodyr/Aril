import {
  MessageTypeProperty,
  SignTypedDataVersion,
  TypedDataUtils,
  typedSignatureHash,
} from '@metamask/eth-sig-util';
import { has } from 'lodash';
import { bytesToHex } from '@ethereumjs/util';

/**
 * Fork: a site's typed data as exactly what its signature covers: only the
 * fields its types name, nested ones included, each in the form it is hashed
 * in. Anything that would hash differently from what the site sent is refused.
 */
export type Types = Record<string, MessageTypeProperty[]>;
export type Value = string | boolean | null | Value[] | { [k: string]: Value };
export type Struct = { [field: string]: Value };

export interface TypedData {
  types: Types;
  primaryType: string;
  domain: Struct;
  message: Struct;
}
export type LegacyTypedData = { type: string; name: string; value: Value }[];

export interface CanonicalTypedData<T = TypedData | LegacyTypedData> {
  data: T;
  /** what the site sent along that isn't part of what gets signed */
  unsigned: string[];
}

class Reader {
  unsigned: string[] = [];
  constructor(
    private types: Types,
    private isV3: boolean,
  ) {}

  struct(type: string, value: unknown, path: string): Struct {
    if (typeof value !== 'object' || !value || Array.isArray(value))
      throw new Error(`${path} isn't an object`);
    const fields = this.types[type];
    const given = value as Record<string, unknown>;
    const signed: Struct = {};
    for (const { name, type: fieldType } of fields) {
      if (name === '__proto__' || has(signed, [name]))
        throw new Error(`${path} has a field that can't be shown`);
      const field = has(given, [name]) ? given[name] : undefined;
      // V3 leaves out what is missing
      if (field === undefined && this.isV3) continue;
      signed[name] = this.value(fieldType, field, `${path}.${name}`);
    }
    for (const name of Object.keys(given))
      if (!has(signed, [name])) this.unsigned.push(`${path}.${name}`);
    return signed;
  }

  value(type: string, value: unknown, path: string): Value {
    if (has(this.types, [type])) {
      if (value === undefined || value === null) return null;
      return this.struct(type, value, path);
    }
    if (type.endsWith(']')) {
      if (!Array.isArray(value)) throw new Error(`${path} isn't a list`);
      const inner = type.slice(0, type.lastIndexOf('['));
      return value.map((item, i) => this.value(inner, item, `${path}[${i}]`));
    }
    const canonical = readValue(type, value);
    if (canonical === undefined)
      throw new Error(`${path} isn't a valid ${type}`);
    return canonical;
  }
}

const HEX = /^(0x)?([0-9a-f]*)$/i;
const readHex = (value: unknown): string | undefined => {
  const digits = typeof value === 'string' && HEX.exec(value)?.[2];
  return typeof digits === 'string'
    ? digits.padStart(digits.length + (digits.length % 2), '0').toLowerCase()
    : undefined;
};
const textToHex = (text: string) => Buffer.from(text, 'utf8').toString('hex');

/** undefined: not a value of this type */
const readValue = (
  type: string,
  value: unknown,
): string | boolean | undefined => {
  if (type === 'string') {
    if (value === null) return '';
    if (typeof value === 'number' && value >= 0 && value < 128)
      // a number is hashed as its bytes, not as its digits
      return String.fromCharCode(value);
    return typeof value === 'string' ? value : undefined;
  }
  if (type === 'bool') {
    if (value === true || value === 'true') return true;
    return value === false || value === 'false' ? false : undefined;
  }
  if (type === 'address') {
    const digits = readHex(value);
    return digits?.length === 40 ? `0x${digits}` : undefined;
  }
  const integer = /^(u?)int(\d*)$/.exec(type);
  if (integer) {
    if (typeof value !== 'string' && typeof value !== 'number')
      return undefined;
    const bits = BigInt(integer[2] || 256);
    try {
      const number = BigInt(value);
      const [min, max] = integer[1]
        ? [0n, 2n ** bits - 1n]
        : [-(2n ** (bits - 1n)), 2n ** (bits - 1n) - 1n];
      return number >= min && number <= max ? number.toString() : undefined;
    } catch {
      return undefined;
    }
  }
  if (/^bytes\d*$/.test(type)) {
    if (typeof value !== 'string') return undefined;
    return `0x${value === '0x' ? '' : (readHex(value) ?? textToHex(value))}`;
  }
  return undefined;
};

/** The hash that gets signed. */
export const typedDataHash = (data: unknown, version: string): string =>
  version === SignTypedDataVersion.V1
    ? typedSignatureHash(data as any)
    : bytesToHex(TypedDataUtils.eip712Hash(data as any, version as any));

const readLegacy = (list: unknown[]): CanonicalTypedData<LegacyTypedData> => {
  const reader = new Reader({}, false);
  return {
    data: list.map((item, i) => {
      const { type, name, value, ...rest } = (item ?? {}) as any;
      if (typeof type !== 'string' || typeof name !== 'string')
        throw new Error(`Field ${i + 1} has no type or name`);
      reader.unsigned.push(...Object.keys(rest).map(key => `${name}.${key}`));
      return { type, name, value: reader.value(type, value, name) };
    }),
    unsigned: reader.unsigned,
  };
};

const readTyped = (sent: any, isV3: boolean): CanonicalTypedData<TypedData> => {
  const primaryType = sent?.primaryType;
  const types: Types = { EIP712Domain: [], ...sent?.types };
  if (typeof primaryType !== 'string' || !has(types, [primaryType]))
    throw new Error("The message's type isn't described");
  for (const fields of Object.values(types))
    if (
      !Array.isArray(fields) ||
      fields.some(
        field =>
          typeof field?.name !== 'string' || typeof field?.type !== 'string',
      )
    )
      throw new Error("The message's types can't be read");
  const domainReader = new Reader({ EIP712Domain: types.EIP712Domain }, isV3);
  const reader = new Reader(types, isV3);
  const data: TypedData = {
    types,
    primaryType,
    domain: domainReader.struct('EIP712Domain', sent.domain ?? {}, 'domain'),
    message:
      primaryType === 'EIP712Domain'
        ? {}
        : reader.struct(primaryType, sent.message, 'message'),
  };
  return { data, unsigned: [...domainReader.unsigned, ...reader.unsigned] };
};

export const readTypedData = (
  sent: unknown,
  version: string,
): CanonicalTypedData => {
  const canonical =
    version === SignTypedDataVersion.V1
      ? readLegacy(sent as unknown[])
      : readTyped(sent, version === SignTypedDataVersion.V3);
  if (typedDataHash(canonical.data, version) !== typedDataHash(sent, version))
    throw new Error("This data can't be shown exactly as it would be signed");
  return canonical;
};
