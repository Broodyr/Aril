import cacheFetch from '@/libs/cache-fetch';
import MarketData from '@/libs/market-data';
import { soon } from '@/libs/market-data/prices';
import type { Price } from '@/libs/market-data/types';
import { polkadotEncodeAddress } from '@enkryptcom/utils';
import { hexToString } from '@polkadot/util';
import {
  Activity,
  ActivityStatus,
  ActivityType,
  SubscanExtrinsicInfo,
  SubstrateRawInfo,
} from '@/types/activity';
import { BaseNetwork } from '@/types/base-network';
import { NetworkNames } from '@enkryptcom/types';
import { numberToHex } from 'web3-utils';
import { HistoryEndpoints } from './configs';
import type { SubstrateNetwork } from '@/providers/polkadot/types/substrate-network';

const TTL = 30000;

type HistoryTransfer = {
  from: string;
  to: string;
  amount: string;
  fee: string;
  success: boolean;
  eventIdx: number;
  assetId?: string;
};

export type HistoryElement = {
  id: string;
  blockNumber: number;
  extrinsicHash: string | null;
  timestamp: string;
  transfer: HistoryTransfer | null;
  assetTransfer: HistoryTransfer | null;
  extrinsic: { success: boolean; module: string; call: string } | null;
};

export type HistoryToken = {
  symbol: string;
  name: string;
  decimals: number;
  icon: string;
};

const FIELDS =
  'id blockNumber extrinsicHash timestamp transfer assetTransfer extrinsic';
const LIST_QUERY = `query($address: String!) {
  historyElements(first: 50, orderBy: TIMESTAMP_DESC, filter: {
    address: { equalTo: $address },
    or: [{ transfer: { isNull: false } }, { assetTransfer: { isNull: false } }]
  }) { nodes { ${FIELDS} } }
}`;
const STATUS_QUERY = `query($address: String!, $hash: String!) {
  historyElements(first: 1, filter: {
    address: { equalTo: $address },
    extrinsicHash: { equalTo: $hash }
  }) { nodes { ${FIELDS} } }
}`;

/** Fork: an error answer used to read as "no activity". */
export const parseHistory = (res: any): HistoryElement[] => {
  const nodes = res?.data?.historyElements?.nodes;
  if (!Array.isArray(nodes)) {
    throw new Error(
      `The history service answered: ${
        res?.errors?.[0]?.message ?? res?.message ?? 'no data'
      }`,
    );
  }
  return nodes;
};

const endpointOf = (network: string) =>
  HistoryEndpoints[network as NetworkNames];

const indexedAddress = (
  address: string,
  networkName: string,
  networkPrefix: number,
) =>
  polkadotEncodeAddress(
    address,
    endpointOf(networkName)?.prefix ?? networkPrefix,
  );

/**
 * One row per transfer: a self-send's -from and -to records are one. A
 * transfer without an extrinsic (an incoming XCM) is keyed by its record id.
 */
export const uniqueTransfers = (elements: HistoryElement[]) => {
  const seen = new Set<string>();
  return elements.filter(el => {
    const transfer = el.transfer ?? el.assetTransfer;
    if (!transfer) return false;
    const key = `${el.extrinsicHash ?? el.id}:${transfer.eventIdx}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

export const toActivity = (
  el: HistoryElement,
  address: string,
  network: { name: string; prefix: number },
  token: HistoryToken & { price: Price },
): Activity => {
  const transfer = (el.transfer ?? el.assetTransfer)!;
  const display = (addr: string) => polkadotEncodeAddress(addr, network.prefix);
  const from = display(transfer.from);
  const to = display(transfer.to);
  const rawInfo: SubstrateRawInfo = {
    from,
    to,
    success: transfer.success,
    hash: el.extrinsicHash ?? el.id,
    block_num: el.blockNumber,
    block_timestamp: Number(el.timestamp),
    module: el.transfer ? 'balances' : 'assets',
    amount: transfer.amount,
    fee: transfer.fee,
    nonce: 0,
    asset_symbol: token.symbol,
    asset_type: '',
  };
  return {
    from,
    to,
    isIncoming: from !== display(address),
    network: network.name as NetworkNames,
    rawInfo,
    status: transfer.success ? ActivityStatus.success : ActivityStatus.failed,
    timestamp: Number(el.timestamp) * 1000,
    value: numberToHex(transfer.amount),
    transactionHash: el.extrinsicHash ?? el.id,
    type: ActivityType.transaction,
    token: {
      decimals: token.decimals,
      icon: token.icon,
      name: token.name,
      symbol: token.symbol,
      price: token.price,
    },
  };
};

/**
 * Details of the Assets-pallet tokens in the history. An id the chain can't
 * describe (no such pallet; Bifrost's ids aren't numbers) gets no row, rather
 * than an amount with the wrong decimals.
 */
const getAssetTokens = async (
  network: SubstrateNetwork,
  ids: string[],
): Promise<Record<string, HistoryToken>> => {
  const tokens: Record<string, HistoryToken> = {};
  const numeric = ids.filter(id => /^\d+$/.test(id));
  if (!numeric.length) return tokens;
  const api = (await network.api()).api as any;
  if (!api.query.assets?.metadata) return tokens;
  const metas = await api.query.assets.metadata.multi(numeric);
  metas.forEach((meta: any, i: number) => {
    const id = numeric[i];
    const { decimals, name, symbol } = meta.toJSON();
    if (!symbol || symbol === '0x') return;
    const known = network.knownTokens?.find(t => t.id === id);
    tokens[id] = {
      decimals,
      icon: known?.icon ?? network.icon,
      symbol: hexToString(symbol),
      // As in the asset list: anyone can name an asset "USD Coin".
      name: known ? hexToString(name) : `#${id} ${hexToString(name)}`,
    };
  });
  return tokens;
};

export default async (
  network: BaseNetwork,
  address: string,
): Promise<Activity[]> => {
  const endpoint = endpointOf(network.name);
  if (!endpoint) throw new Error(`No history source for ${network.name_long}`);
  const substrate = network as SubstrateNetwork;
  const elements = uniqueTransfers(
    parseHistory(
      await cacheFetch(
        {
          url: endpoint.url,
          post: {
            query: LIST_QUERY,
            variables: {
              address: indexedAddress(address, network.name, substrate.prefix),
            },
          },
          headers: { 'Content-Type': 'application/json' },
          check: parseHistory,
        },
        TTL,
      ),
    ),
  );
  const price = network.coingeckoID
    ? await soon(new MarketData().getTokenPrice(network.coingeckoID))
    : null;
  const assetTokens = await getAssetTokens(substrate, [
    ...new Set(
      elements
        .map(el => el.assetTransfer?.assetId)
        .filter((id): id is string => !!id),
    ),
  ]);
  const native = {
    decimals: network.decimals,
    icon: network.icon,
    name: network.currencyNameLong,
    symbol: network.currencyName,
    price,
  };
  return elements.flatMap(el => {
    if (el.transfer) return [toActivity(el, address, substrate, native)];
    const token = assetTokens[el.assetTransfer!.assetId ?? ''];
    return token
      ? [toActivity(el, address, substrate, { ...token, price: null })]
      : [];
  });
};

/** What the chain did with a sent extrinsic; null until it's indexed. */
export const parseExtrinsicStatus = (
  res: any,
  hash: string,
): SubscanExtrinsicInfo | null => {
  const el = parseHistory(res)[0];
  if (!el) return null;
  const success =
    el.transfer?.success ?? el.assetTransfer?.success ?? el.extrinsic?.success;
  if (success === undefined) return null;
  return {
    success,
    finalized: true,
    pending: false,
    extrinsic_hash: hash,
    call_module: el.extrinsic?.module ?? '',
    block_timestamp: Number(el.timestamp),
    block_num: el.blockNumber,
  };
};

/** Null when there's no answer yet, or no history source for this network. */
export const getExtrinsicStatus = async (
  networkName: string,
  networkPrefix: number,
  hash: string,
  from?: string,
): Promise<SubscanExtrinsicInfo | null> => {
  const endpoint = endpointOf(networkName);
  if (!endpoint || !from) return null;
  const res = await fetch(endpoint.url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query: STATUS_QUERY,
      variables: {
        address: indexedAddress(from, networkName, networkPrefix),
        hash,
      },
    }),
  }).then(r => r.json());
  return parseExtrinsicStatus(res, hash);
};
