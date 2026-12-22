import { TypedDataUtils } from '@metamask/eth-sig-util';
import { has } from 'lodash';
import { formatDeadline } from '@/libs/signing/deadline';
import { showHidden } from '@/libs/signing/text';
import { DetailRow, Notice } from '@/libs/signing/types';
import type { EvmNetwork } from '../../types/evm-network';
import { isActiveChainId } from '../transaction/chain-id';
import { isUnlimited } from '../transaction/calls';
import { describeAmount, TokenLookup } from '../transaction/token-info';
import {
  LegacyTypedData,
  readTypedData,
  Struct,
  TypedData,
  Value,
} from './canonical';

export interface PermitToken {
  /** the symbol, or that it is unknown */
  name: string;
  contract: string;
  amount: string;
  isUnlimited: boolean;
  note?: string;
}
export interface Permit {
  title: string;
  text: string;
  tokens: PermitToken[];
  spender: string;
  rows: DetailRow[];
}
export interface TypedDataDescription {
  /** what gets signed, and nothing else */
  data: TypedData | LegacyTypedData;
  version: string;
  type: string;
  permit?: Permit;
  /** the signed fields as JSON, hidden characters spelled out */
  fields: string;
  notices: Notice[];
}

interface Context {
  network: Pick<EvmNetwork, 'chainID' | 'displayAddress'>;
  from: string;
  lookUpToken: TokenLookup;
}

const PERMIT2 = '0x000000000022d473030f116ddee9f6b43ac78ba3';
const DETAILS =
  'PermitDetails(address token,uint160 amount,uint48 expiration,uint48 nonce)';
const PERMISSIONS = 'TokenPermissions(address token,uint256 amount)';

const LAYOUTS: Record<string, 'eip2612' | 'dai' | 'allowance' | 'transfer'> = {
  'Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)':
    'eip2612',
  'Permit(address holder,address spender,uint256 nonce,uint256 expiry,bool allowed)':
    'dai',
  [`PermitSingle(PermitDetails details,address spender,uint256 sigDeadline)${DETAILS}`]:
    'allowance',
  [`PermitBatch(PermitDetails[] details,address spender,uint256 sigDeadline)${DETAILS}`]:
    'allowance',
  [`PermitTransferFrom(TokenPermissions permitted,address spender,uint256 nonce,uint256 deadline)${PERMISSIONS}`]:
    'transfer',
  [`PermitBatchTransferFrom(TokenPermissions[] permitted,address spender,uint256 nonce,uint256 deadline)${PERMISSIONS}`]:
    'transfer',
};
// These add a field of the site's own at the end, of any type.
const WITNESS =
  /^Permit(Batch)?WitnessTransferFrom\(TokenPermissions(\[\])? permitted,address spender,uint256 nonce,uint256 deadline,\w+ \w+\)/;

const layoutOf = ({ primaryType, types }: TypedData) => {
  const encoded = TypedDataUtils.encodeType(primaryType, types);
  if (has(LAYOUTS, [encoded])) return LAYOUTS[encoded];
  const witness = WITNESS.exec(encoded);
  return witness &&
    !witness[1] === !witness[2] &&
    TypedDataUtils.encodeType('TokenPermissions', types) === PERMISSIONS
    ? 'transfer'
    : undefined;
};

const describePermit = async (
  data: TypedData,
  { network, from, lookUpToken }: Context,
): Promise<Permit | undefined> => {
  const layout = layoutOf(data);
  if (!layout) return undefined;
  const { message } = data;
  // part of the domain only if the domain's type names it
  const contract = data.domain.verifyingContract;
  if (typeof contract !== 'string') return undefined;
  const show = (address: Value) => network.displayAddress(address as string);
  const big = (value: Value) => BigInt(value as string);

  const describeToken = async (
    address: string,
    amount: bigint,
    until?: string,
  ): Promise<PermitToken> => {
    const token = await lookUpToken(address);
    const unlimited = isUnlimited(amount);
    const { value, unit } = describeAmount(amount, token);
    const isKnown = token.decimals !== undefined;
    const notes = [
      until && `Allowed until: ${until}`,
      isKnown &&
        !token.isListed &&
        `Not on the token list: "${token.name}" is only what the contract calls itself.`,
    ].filter(Boolean);
    return {
      name: isKnown ? token.symbol : 'Unknown token',
      contract: show(address),
      amount: unlimited ? 'Unlimited' : `${value} ${unit}`,
      isUnlimited: unlimited,
      note: notes.join('. ') || undefined,
    };
  };
  const listOf = (value: Value) =>
    (Array.isArray(value) ? value : [value]) as Struct[];

  const rows: DetailRow[] = [];
  const signer = message.owner ?? message.holder;
  if (typeof signer === 'string' && signer !== from.toLowerCase())
    rows.push({
      label: 'Owner',
      value: show(signer),
      isCode: true,
      note: "Not the account you're signing with",
    });
  if (layout === 'allowance' || layout === 'transfer')
    rows.push({
      label: 'Through',
      value: show(contract),
      isCode: true,
      note:
        contract === PERMIT2
          ? 'Permit2'
          : "Not Permit2's usual address. Only sign if you know this contract.",
    });
  const deadline =
    message.deadline ?? message.sigDeadline ?? message.expiry ?? '0';
  const isForever = layout === 'dai' && big(deadline) === 0n;
  rows.push({
    label: layout === 'dai' ? 'Allowed until' : 'Signature can be used until',
    value: isForever ? 'Never ends' : formatDeadline(big(deadline)),
  });

  const allowance = {
    title: 'Token approval',
    text: 'This signature lets the spender take tokens from you, without another request.',
    spender: show(message.spender),
    rows,
  };
  switch (layout) {
    case 'eip2612':
      return {
        ...allowance,
        tokens: [await describeToken(contract, big(message.value))],
      };
    case 'dai': {
      const token = await describeToken(contract, 0n);
      return {
        ...allowance,
        ...(message.allowed
          ? {}
          : { text: "This signature ends the spender's permission." }),
        tokens: [
          {
            ...token,
            amount: message.allowed ? 'Unlimited' : 'None',
            isUnlimited: !!message.allowed,
          },
        ],
      };
    }
    case 'allowance':
      return {
        ...allowance,
        tokens: await Promise.all(
          listOf(message.details).map(({ token, amount, expiration }) =>
            describeToken(
              token as string,
              big(amount),
              big(expiration)
                ? formatDeadline(big(expiration))
                : 'only in the block it is used in',
            ),
          ),
        ),
      };
    case 'transfer':
      return {
        ...allowance,
        title: 'Token transfer',
        text: 'This signature lets the spender take these tokens from you once, without another request.',
        tokens: await Promise.all(
          listOf(message.permitted).map(({ token, amount }) =>
            describeToken(token as string, big(amount)),
          ),
        ),
      };
  }
};

const showAll = (value: Value): Value => {
  if (typeof value === 'string') return showHidden(value);
  if (Array.isArray(value)) return value.map(showAll);
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [showHidden(k), showAll(v)]),
    );
  return value;
};

/** Fork: what a typed-data signature covers, read only from what is signed. */
export const describeTypedData = async (
  sent: unknown,
  version: string,
  context: Context,
): Promise<TypedDataDescription> => {
  const { data, unsigned } = readTypedData(sent, version);
  const notices: Notice[] = [];
  const isLegacy = Array.isArray(data);

  if (!isLegacy) {
    const { chainId } = data.domain;
    if (typeof chainId !== 'string')
      notices.push({
        level: 'info',
        text: "This doesn't name a network, so it may count on every one.",
      });
    else if (!isActiveChainId(chainId, context.network.chainID))
      throw new Error(
        `This is for the network with chain ID ${chainId}, not for the one in use`,
      );
  }
  const permit = isLegacy ? undefined : await describePermit(data, context);
  if (!permit)
    notices.unshift({
      level: 'warning',
      text: "The wallet doesn't know this kind of request, so everything it signs is listed below. A signature can hand over tokens without a transaction: only sign if you trust this site.",
    });
  if (unsigned.length)
    notices.push({
      level: 'warning',
      text: `The site also sent data that this signature doesn't cover, so it isn't shown: ${showHidden(unsigned.slice(0, 5).join(', '))}${unsigned.length > 5 ? ` and ${unsigned.length - 5} more` : ''}.`,
    });
  return {
    data,
    version,
    type: isLegacy ? 'V1' : showHidden(data.primaryType),
    permit,
    fields: JSON.stringify(
      isLegacy
        ? data.map(({ name, type, value }) => ({
            name: showHidden(name),
            type,
            value: showAll(value),
          }))
        : {
            ...(data.primaryType === 'EIP712Domain'
              ? {}
              : { message: showAll(data.message) }),
            domain: showAll(data.domain),
          },
    ),
    notices,
  };
};
