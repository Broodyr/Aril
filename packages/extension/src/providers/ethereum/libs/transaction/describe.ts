import {
  bigIntToBytes,
  bytesToHex,
  generateAddress,
  hexToBytes,
} from '@ethereumjs/util';
import type {
  FeeMarketEIP1559Transaction,
  LegacyTransaction,
} from '@ethereumjs/tx';
import { BigNumber } from 'bignumber.js';
import { formatDeadline } from '@/libs/signing/deadline';
import { DetailRow, Notice } from '@/libs/signing/types';
import type { EvmNetwork } from '../../types/evm-network';
import { decodeCall, isUnlimited } from './calls';
import {
  describeAmount,
  formatUnits,
  TokenAmount,
  TokenInfo,
  TokenLookup,
} from './token-info';

export type FinalTransaction = LegacyTransaction | FeeMarketEIP1559Transaction;

export interface SentAmount extends TokenAmount {
  base: bigint;
  /** undefined: the network's own coin */
  token?: TokenInfo;
  icon?: string;
}
export interface Allowance {
  /** reads: "<site> asks you to <before> <amount> <after>" */
  before: string;
  amount: string;
  after: string;
}
export interface TransactionDescription {
  title: string;
  sendsLabel: string;
  sends: SentAmount[];
  allowance?: Allowance;
  target: { label: string; address: string };
  rows: DetailRow[];
  notices: Notice[];
  data: string;
  /** the raw data is all there is to go by */
  isDataOpen: boolean;
  /** the token this is about, also when none of it is sent */
  token?: TokenInfo;
  /** why this can't be sent at all */
  refusal?: string;
}

interface Context {
  network: Pick<
    EvmNetwork,
    'decimals' | 'currencyName' | 'icon' | 'displayAddress'
  >;
  /** the account that signs */
  from: string;
  lookUpToken: TokenLookup;
  /** the nonce the network expects next */
  nextNonce: bigint;
  /** the site chose the nonce, rather than the wallet */
  isNonceFromSite: boolean;
}

const tokenRow = (token: TokenInfo, address: string): DetailRow => ({
  label: 'Token contract',
  value: address,
  isCode: true,
  note: token.isListed
    ? undefined
    : token.decimals === undefined
      ? "The wallet doesn't know this token."
      : `Not on the token list: "${token.name}" is only what the contract calls itself.`,
});

/** What a site put after a call's arguments. */
const extraRow = (extra: string): DetailRow => {
  const MOST = 2 + 2 * 64;
  const count = new BigNumber((extra.length - 2) / 2).toFormat();
  return {
    label: 'Extra data',
    value: extra.length > MOST ? `${extra.slice(0, MOST)}…` : extra,
    note: `The site added ${count} bytes after the call, often a tag to track where it came from. Token contracts ignore it.`,
    isCode: true,
  };
};

const describeNonce = (nonce: bigint, next: bigint): Notice | undefined => {
  if (nonce === next) return undefined;
  const chosen = `The site chose the transaction number (nonce) ${nonce}; your next one is ${next}.`;
  return {
    level: 'warning',
    text:
      nonce > next
        ? `${chosen} It stays pending until you have sent the ones in between.`
        : `${chosen} It replaces a transaction of yours that is still pending, or fails if that one has gone through.`,
  };
};

/**
 * Fork: what a transaction does, read only from the transaction that gets
 * signed. The fee is the popup's: see prepareTiers.
 */
export const describeTransaction = async (
  tx: FinalTransaction,
  { network, from, lookUpToken, nextNonce, isNonceFromSite }: Context,
): Promise<TransactionDescription> => {
  const data = bytesToHex(tx.data);
  const to = tx.to?.toString();
  const show = (address: string) => network.displayAddress(address);
  const nonceNotice = describeNonce(tx.nonce, nextNonce);
  const native: SentAmount[] =
    tx.value > 0n
      ? [
          {
            base: tx.value,
            value: formatUnits(tx.value, network.decimals),
            unit: network.currencyName,
            icon: network.icon,
          },
        ]
      : [];
  const common = {
    sendsLabel: "You're sending",
    sends: native,
    rows: isNonceFromSite
      ? [{ label: 'Nonce (set by the site)', value: `${tx.nonce}` }]
      : ([] as DetailRow[]),
    notices: nonceNotice ? [nonceNotice] : ([] as Notice[]),
    data,
    isDataOpen: false,
  };

  if (!to) {
    const created = bytesToHex(
      generateAddress(
        hexToBytes(from as `0x${string}`),
        bigIntToBytes(tx.nonce),
      ),
    );
    return {
      ...common,
      title: 'Contract creation',
      target: { label: 'NEW CONTRACT', address: show(created) },
      notices: [
        ...common.notices,
        {
          level: 'warning',
          text: "This creates a contract. The wallet can't tell what its code does.",
        },
      ],
      isDataOpen: true,
    };
  }

  const call = decodeCall(data);
  switch (call.kind) {
    case 'none':
      return {
        ...common,
        title: 'Send',
        sends: native.length
          ? native
          : [
              {
                base: 0n,
                value: '0',
                unit: network.currencyName,
                icon: network.icon,
              },
            ],
        target: { label: 'TO', address: show(to) },
      };
    case 'unknown':
      return {
        ...common,
        title: 'Unknown contract call',
        target: { label: 'CONTRACT', address: show(to) },
        notices: [
          ...common.notices,
          {
            level: 'warning',
            text: "Unknown contract call. The wallet can't tell what it does. It could move your tokens or let someone else move them, so only send it if you trust this site.",
          },
        ],
        isDataOpen: true,
      };
    case 'malformed':
      return {
        ...common,
        title: 'Malformed contract call',
        target: { label: 'CONTRACT', address: show(to) },
        isDataOpen: true,
        refusal: `This calls ${call.signature}, but its data isn't encoded the standard way, so the wallet can't be sure what it would do. It can't be sent.`,
      };
  }

  const contract = call.kind === 'permit2Approve' ? call.token : to;
  const token = await lookUpToken(contract);
  const rows: DetailRow[] = [
    tokenRow(token, show(contract)),
    ...(call.extra ? [extraRow(call.extra)] : []),
    ...common.rows,
  ];
  const about = { ...common, token, rows };
  const tokenName =
    token.decimals === undefined ? 'of an unknown token' : token.symbol;

  if (call.kind === 'transfer' || call.kind === 'transferFrom') {
    const isOthers =
      call.kind === 'transferFrom' &&
      call.from.toLowerCase() !== from.toLowerCase();
    return {
      ...about,
      title: 'Token transfer',
      sendsLabel: isOthers
        ? "You're moving, from another account"
        : "You're sending",
      sends: [
        {
          ...describeAmount(call.amount, token),
          base: call.amount,
          token,
          icon: token.icon,
        },
        ...native,
      ],
      target: { label: 'TO', address: show(call.to) },
      rows: isOthers
        ? [
            { label: 'Taken from', value: show(call.from), isCode: true },
            ...rows,
          ]
        : rows,
    };
  }

  const target = { label: 'SPENDER', address: show(call.spender) };
  if (call.kind === 'setApprovalForAll')
    return {
      ...about,
      title: 'Approval',
      target,
      allowance: call.isApproved
        ? {
            before: 'let the spender below move',
            amount: 'everything',
            after: 'you have, now or later, in the collection below',
          }
        : {
            before: 'stop the spender below from moving',
            amount: 'your items',
            after: 'in the collection below',
          },
    };

  // An NFT is approved with the same call, by its number. Its contract gives no
  // decimals, or 0.
  if (
    call.kind === 'approve' &&
    call.amount === 0n &&
    !token.decimals &&
    !token.isListed
  )
    return {
      ...about,
      title: 'Approval',
      target,
      allowance: {
        before: 'let the spender below',
        amount: 'take NFT number 0',
        after:
          'if this contract holds NFTs. If it is a token, this takes back what they may spend',
      },
      notices: [
        ...common.notices,
        {
          level: 'warning',
          text: "The wallet can't tell whether this contract is a token or a collection of NFTs, and this request means opposite things for the two.",
        },
      ],
    };

  const amount = describeAmount(call.amount, token);
  const isMore = call.kind === 'increaseAllowance';
  const through = call.kind === 'permit2Approve' ? ` through Permit2` : '';
  const allowance: Allowance = isUnlimited(call.amount)
    ? {
        before: 'let the spender below spend',
        amount: 'unlimited',
        after: `${tokenName}${through}`,
      }
    : call.amount === 0n
      ? {
          before: isMore
            ? 'raise what the spender below may spend by'
            : 'take back what the spender below may spend, leaving',
          amount: '0',
          after: `${tokenName}${through}`,
        }
      : {
          before: isMore
            ? 'let the spender below spend another'
            : 'let the spender below spend',
          amount: amount.value,
          after: `${amount.unit}${through}`,
        };
  if (call.kind === 'permit2Approve')
    rows.push(
      {
        label: 'Allowed until',
        value: call.expiration
          ? formatDeadline(call.expiration)
          : 'Only in the block it is included in',
      },
      { label: 'Called contract', value: show(to), isCode: true },
    );
  return { ...about, title: 'Approval', target, allowance };
};
