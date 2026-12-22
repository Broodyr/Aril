import cacheFetch from '@/libs/cache-fetch';
import { HaskoinUnspentType } from '../types';
import { NetworkNames } from '@enkryptcom/types';

const OrdinalsEndpoint = 'https://partners.mewapi.io/ordinals/';
const CACHE_TTL = 60 * 1000;
const MAX_ITEMS = 100;

const supportedNetworks = [NetworkNames.Bitcoin];

interface OridnalType {
  inscriptionId: string;
  output: string;
  preview: string;
  inscriptionNumber: string;
  location: string;
}
export const getAllOrdinals = (
  address: string,
  networkName: string,
  currentItems: OridnalType[],
): Promise<OridnalType[]> => {
  const query = `${OrdinalsEndpoint}${networkName.toLowerCase()}/ordinals/inscriptions?address=${address}&cursor=${
    currentItems.length
  }&size=${MAX_ITEMS}`;
  return cacheFetch(
    {
      url: query,
      check: json => {
        if (json?.code !== 0 || !Array.isArray(json.data?.list))
          throw new Error("Unknown error, can't retrieve ordinals");
      },
    },
    CACHE_TTL,
  ).then(json => {
    const items: OridnalType[] = json.data.list as OridnalType[];
    currentItems = currentItems.concat(items);
    if (json.data.total === currentItems.length) return currentItems;
    // Fork: an empty page would otherwise ask again forever.
    if (!items.length)
      throw new Error("Unknown error, can't retrieve ordinals");
    return getAllOrdinals(address, networkName, currentItems);
  });
};

/**
 * Which sat of its coin an inscription sits on, from its location
 * (`txid:vout:offset`, ord's satpoint). Null when the location doesn't name
 * that coin or isn't in that form: the caller then treats the whole coin as
 * the inscription's.
 */
export const inscriptionOffset = (
  location: string | undefined,
  output: string,
  coinValue: number,
): number | null => {
  const parts = (location ?? '').split(':');
  if (parts.length !== 3 || `${parts[0]}:${parts[1]}` !== output) return null;
  if (!/^\d+$/.test(parts[2])) return null;
  const offset = Number(parts[2]);
  return offset < coinValue ? offset : null;
};

/**
 * Fork: notes on each coin the inscriptions it holds (`inscriptions`), and
 * keeps the coin. A coin with inscriptions is never spent as plain BTC
 * (isSpendable); WP11 can split it so the BTC comes free and each inscription
 * keeps a small output. Upstream dropped these coins here, and its
 * "<= 1000 sats is probably an ordinal" check hid every small coin on an
 * address holding any ordinal, so Max sent less than the balance shown.
 */
export const markInscriptions = (
  address: string,
  networkName: string,
  utxos: HaskoinUnspentType[],
): Promise<HaskoinUnspentType[]> => {
  if (!supportedNetworks.includes(networkName as NetworkNames))
    return Promise.resolve(utxos);
  return getAllOrdinals(address, networkName, []).then(ordinals => {
    const byOutput = new Map<string, OridnalType[]>();
    ordinals.forEach(ord =>
      byOutput.set(ord.output, [...(byOutput.get(ord.output) ?? []), ord]),
    );
    return utxos.map(utxo => {
      const output = `${utxo.txid}:${utxo.index}`;
      const found = byOutput.get(output);
      if (!found) return utxo;
      return {
        ...utxo,
        inscriptions: found.map(ord => ({
          id: ord.inscriptionId,
          number: String(ord.inscriptionNumber),
          offset: inscriptionOffset(ord.location, output, utxo.value),
        })),
      };
    });
  });
};
