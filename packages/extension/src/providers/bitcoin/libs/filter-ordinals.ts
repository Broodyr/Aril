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
    },
    CACHE_TTL,
  ).then(json => {
    if (json.code !== 0)
      throw new Error("Unknown error, can't retrieve ordinals");
    const items: OridnalType[] = json.data.list as OridnalType[];
    currentItems = currentItems.concat(items);
    if (json.data.total === currentItems.length) return currentItems;
    // Fork: an empty page would otherwise ask again forever.
    if (!items.length)
      throw new Error("Unknown error, can't retrieve ordinals");
    return getAllOrdinals(address, networkName, currentItems);
  });
};

export const filterOutOrdinals = (
  address: string,
  networkName: string,
  utxos: HaskoinUnspentType[],
): Promise<HaskoinUnspentType[]> => {
  if (!supportedNetworks.includes(networkName as NetworkNames))
    return Promise.resolve(utxos);
  // Fork: exclude exactly the outputs that hold inscriptions. Upstream's
  // "<= 1000 sats is probably an ordinal" check ran inside this loop, so it
  // hid every small coin, but only for addresses holding at least one
  // ordinal; Max then sent less than the balance shown.
  return getAllOrdinals(address, networkName, []).then(ordinals => {
    const inscribed = new Set(ordinals.map(ord => ord.output));
    return utxos.filter(utxo => !inscribed.has(`${utxo.txid}:${utxo.index}`));
  });
};
