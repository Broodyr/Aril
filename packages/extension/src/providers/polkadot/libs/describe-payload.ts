import type { ApiPromise } from '@polkadot/api';
import type { GenericExtrinsicPayload, Metadata } from '@polkadot/types';
import { findUnknownExtensions } from '@polkadot/types/extrinsic/signedExtensions';
import type { Codec, SignerPayloadJSON } from '@polkadot/types/types';
import type { Call } from '@polkadot/types/interfaces';
import { isHex, u8aToHex } from '@polkadot/util';
import { fromBase } from '@enkryptcom/utils';
import { BigNumber } from 'bignumber.js';
import { showHidden } from '@/libs/signing/text';
import { DetailRow, Notice } from '@/libs/signing/types';
import type { SubstrateNetwork } from '../types/substrate-network';

export interface Transfer {
  to: string;
  /** exact, or "Everything" */
  amount: string;
  symbol: string;
  /** the network's own coin, in base units; undefined for all or an asset */
  native?: bigint;
  note?: string;
}
export interface PayloadDescription {
  /** what gets signed */
  payload: GenericExtrinsicPayload;
  /** the call's name on the chain */
  call: string;
  transfers: Transfer[];
  /** network coin the calls send, without the fee */
  spends: bigint;
  tip: bigint;
  /** without the tip; undefined when the node couldn't say */
  fee?: bigint;
  /** the account's coins; undefined when the node couldn't say */
  balance?: bigint;
  rows: DetailRow[];
  notices: Notice[];
  /** the calls' parameters, and the call as it is signed */
  details: DetailRow[];
  /** the details are all there is to go by */
  isUnknown: boolean;
}

type Network = Pick<
  SubstrateNetwork,
  | 'name_long'
  | 'decimals'
  | 'currencyName'
  | 'displayAddress'
  | 'genesisHash'
  | 'knownTokens'
>;
interface Context {
  api: ApiPromise;
  network: Network;
}

const ACCOUNT_ID = /^0x[0-9a-f]{64}$/;

/**
 * The extensions a version 4 transaction carries, from the chain itself. From
 * metadata 16 on, a chain lists the ones of newer transactions too.
 */
const getExtensions = (api: ApiPromise): string[] => {
  const metadata = api.runtimeMetadata as Metadata;
  interface Extension {
    identifier: Codec;
    type: any;
    implicit?: any;
    additionalSigned?: any;
  }
  let extensions: Extension[];
  if (metadata.version >= 16) {
    const { extrinsic } = metadata.asV16;
    const all = [...extrinsic.transactionExtensions] as Extension[];
    const inV4 = [...extrinsic.transactionExtensionsByVersion.entries()].find(
      ([version]) => version.toNumber() === 0,
    );
    if (!inV4) throw new Error("This chain doesn't take this kind of request");
    extensions = [...inV4[1]].map(index => all[index.toNumber()]);
  } else {
    const { extrinsic } =
      metadata.version === 15 ? metadata.asV15 : metadata.asV14;
    extensions = [...extrinsic.signedExtensions] as Extension[];
  }
  const names = extensions.map(({ identifier }) => identifier.toString());
  // The library skips extensions it doesn't know. That is only right if they
  // add nothing to what is signed.
  const isEmpty = (type: any) =>
    api.registry.lookup.getTypeDef(type).type === 'Null';
  const unknown = findUnknownExtensions(names);
  const missing = extensions.find(
    ({ identifier, type, implicit, additionalSigned }) =>
      unknown.includes(identifier.toString()) &&
      !(isEmpty(type) && isEmpty(implicit ?? additionalSigned)),
  );
  if (missing)
    throw new Error(
      `This chain has a new rule (${missing.identifier}) that the wallet doesn't know yet`,
    );
  return names;
};

const nameOf = ({ section, method }: Call) => `${section}.${method}`;
const BATCHES = ['utility.batch', 'utility.batchAll', 'utility.forceBatch'];
const unpack = (call: Call): Call[] =>
  BATCHES.includes(nameOf(call))
    ? [...(call.args[0] as unknown as Call[])].flatMap(unpack)
    : [call];

const readArgs = (call: Call): Record<string, any> =>
  Object.fromEntries(
    call.meta.fields.map((field, i) => [
      field.name.unwrapOr(i).toString(),
      call.args[i],
    ]),
  );
const show = (value: Codec): string =>
  showHidden(
    typeof value.toHuman() === 'string'
      ? (value.toHuman() as string)
      : JSON.stringify(value.toHuman()),
  );

/** What the calls this wallet explains do. undefined: not one of them. */
const describeCall = async (
  call: Call,
  { api, network }: Context,
): Promise<
  { transfer?: Transfer; notice?: Notice; row?: DetailRow } | undefined
> => {
  const { section, method } = call;
  const args = readArgs(call);
  const accountOf = (address: any): string | undefined => {
    // a MultiAddress, or the account itself on chains without them
    const id = address?.type === 'Id' ? address.inner : address;
    const hex = id?.toHex?.();
    return ACCOUNT_ID.test(hex) ? network.displayAddress(hex) : undefined;
  };
  const format = (amount: bigint, decimals: number) =>
    new BigNumber(fromBase(amount.toString(), decimals)).toFormat();

  /** An asset's exact amount; ids aren't unique by name, so they're shown. */
  const describeAsset = async (id: Codec, amount?: bigint) => {
    const human = show(id).split(',').join('');
    const pallet = section as 'assets' | 'foreignAssets';
    const metadata = (await api.query[pallet]?.metadata?.(id)) as any;
    const symbol: string = metadata?.symbol?.toUtf8?.() ?? '';
    const isKnown = !!symbol;
    const listed =
      section === 'assets' &&
      network.knownTokens?.some(token => token.id === human);
    return {
      amount:
        amount === undefined
          ? 'Everything'
          : format(amount, isKnown ? metadata.decimals.toNumber() : 0),
      symbol: isKnown ? showHidden(symbol) : `raw units of an unknown asset`,
      note: listed
        ? `Asset ${human}`
        : `Asset ${human}. Anyone can give an asset any name, so check the number.`,
    };
  };

  const to = accountOf(args.dest ?? args.target);
  if (section === 'balances') {
    if (!to) return undefined;
    if (method === 'transferAll')
      return {
        transfer: { to, amount: 'Everything', symbol: network.currencyName },
      };
    if (
      !['transfer', 'transferKeepAlive', 'transferAllowDeath'].includes(method)
    )
      return undefined;
    const native: bigint = args.value.toBigInt();
    return {
      transfer: {
        to,
        native,
        amount: format(native, network.decimals),
        symbol: network.currencyName,
      },
    };
  }
  if (section === 'currencies' && method === 'transferNativeCurrency' && to) {
    const native: bigint = args.amount.toBigInt();
    return {
      transfer: {
        to,
        native,
        amount: format(native, network.decimals),
        symbol: network.currencyName,
      },
    };
  }
  if (
    ((section === 'currencies' && method === 'transfer') ||
      (section === 'tokens' &&
        ['transfer', 'transferKeepAlive'].includes(method))) &&
    to
  )
    return {
      transfer: {
        to,
        amount: format(args.amount.toBigInt(), 0),
        symbol: 'raw units',
        note: `Token ${show(args.currencyId ?? args.currency_id)}`,
      },
    };
  if (section === 'assets' || section === 'foreignAssets') {
    if (['transfer', 'transferKeepAlive'].includes(method) && to)
      return {
        transfer: {
          to,
          ...(await describeAsset(args.id, args.amount.toBigInt())),
        },
      };
    if (method === 'transferAll' && to)
      return { transfer: { to, ...(await describeAsset(args.id)) } };
    const delegate = accountOf(args.delegate);
    if (method === 'approveTransfer' && delegate) {
      const asset = await describeAsset(args.id, args.amount.toBigInt());
      return {
        row: {
          label: 'May spend your tokens',
          value: delegate,
          note: `${asset.amount} ${asset.symbol}. ${asset.note}`,
          isCode: true,
        },
        notice: {
          level: 'danger',
          text: 'This lets someone else spend tokens of yours later, without asking again. Only continue if you trust this site.',
        },
      };
    }
  }
  const proxy = accountOf(args.delegate);
  if (section === 'proxy' && method === 'addProxy' && proxy)
    return {
      row: {
        label: 'May act for your account',
        value: proxy,
        note: `As ${show(args.proxyType ?? args.proxy_type)}`,
        isCode: true,
      },
      notice: {
        level: 'danger',
        text: 'This lets another account act for yours: it could take what you have, now or later. Only continue if you know that account.',
      },
    };
  return undefined;
};

const inTime = <T>(promise: Promise<T>): Promise<T | undefined> => {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([
    promise.catch(e => {
      console.error(e);
      return undefined;
    }),
    new Promise<undefined>(resolve => {
      timer = setTimeout(() => resolve(undefined), 10_000);
    }),
  ]).finally(() => clearTimeout(timer));
};

/**
 * Fork: what a payload does, read with the metadata of the chain's own node.
 * Throws if the payload isn't for that chain as it is now, or if any part of
 * what gets signed isn't what is described.
 */
export const describePayload = async (
  sent: SignerPayloadJSON,
  { api, network }: Context,
): Promise<PayloadDescription> => {
  const { registry } = api;
  const genesisHash = api.genesisHash.toHex();
  if (genesisHash !== network.genesisHash.toLowerCase())
    throw new Error(`The node isn't on ${network.name_long}`);
  if (sent.genesisHash?.toLowerCase() !== genesisHash)
    throw new Error('This is for another chain');
  if (sent.version !== 4)
    throw new Error(`Transactions of version ${sent.version} aren't supported`);
  if (!isHex(sent.method)) throw new Error("The call isn't hex");

  registry.setSignedExtensions(getExtensions(api));
  const payload = registry.createType('ExtrinsicPayload', sent, {
    version: 4,
  }) as unknown as GenericExtrinsicPayload;
  const { specVersion, transactionVersion } = api.runtimeVersion;
  if (
    !payload.specVersion.eq(specVersion) ||
    !payload.transactionVersion.eq(transactionVersion)
  )
    throw new Error(
      `${network.name_long} has been upgraded since this was made. Reload the site and try again`,
    );

  const call = registry.createType('Call', sent.method) as Call;
  const bytes = call.toHex();
  if (
    bytes !== sent.method.toLowerCase() ||
    payload.genesisHash.toHex() !== genesisHash ||
    !u8aToHex(payload.toU8a({ method: true } as any)).startsWith(bytes)
  )
    throw new Error("The call can't be shown exactly as it would be signed");

  const calls = unpack(call);
  const described = await Promise.all(
    calls.map(inner => describeCall(inner, { api, network })),
  );
  const isUnknown = !calls.length || described.some(found => !found);
  const transfers = described.flatMap(found => found?.transfer ?? []);
  const { era } = payload;
  const tip = payload.tip.toBigInt();
  const usesAsset =
    payload.assetId !== undefined && !(payload.assetId as any).isEmpty;

  const notices: Notice[] = described.flatMap(found => found?.notice ?? []);
  if (isUnknown)
    notices.push({
      level: 'warning',
      text: `The wallet can't explain ${calls.length > 1 ? 'all of these calls' : `the call ${nameOf(call)}`}. It could have an effect you don't expect, so check the details below and only sign if you trust this site.`,
    });
  if (!era.isMortalEra)
    notices.push({
      level: 'warning',
      text: 'This never expires: until your account sends another transaction, the site can send it whenever it likes.',
    });

  const [fee, account] = await Promise.all([
    inTime(
      api
        .tx(call)
        .paymentInfo(sent.address, { era: 0 })
        .then(({ partialFee }) => partialFee.toBigInt()),
    ),
    inTime(api.query.system.account(sent.address) as Promise<any>),
  ]);

  return {
    payload,
    call: nameOf(call),
    transfers,
    spends: transfers.reduce((all, { native }) => all + (native ?? 0n), 0n),
    tip,
    fee,
    balance: account?.data.free.toBigInt(),
    rows: [
      {
        label: 'Call',
        value: nameOf(call),
        note:
          calls.length === 1 && calls[0] === call
            ? undefined
            : calls.map(nameOf).join(', ') || 'No calls in it',
      },
      ...described.flatMap(found => found?.row ?? []),
      ...(usesAsset
        ? [{ label: 'Fee paid in', value: show(payload.assetId as any) }]
        : []),
      {
        label: 'Expires',
        value: era.isMortalEra
          ? `Within ${era.asMortalEra.period.toNumber()} blocks`
          : 'Never',
      },
    ],
    notices,
    details: [
      ...calls.flatMap(inner => [
        { label: nameOf(inner), value: '' },
        ...Object.entries(readArgs(inner)).map(([name, value]) => ({
          label: name,
          value: show(value),
          isCode: true,
        })),
      ]),
      { label: 'Nonce', value: payload.nonce.toString() },
      { label: 'Call as signed', value: bytes, isCode: true },
    ],
    isUnknown,
  };
};
