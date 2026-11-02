import cacheFetch from '@/libs/cache-fetch';
import { NetworkNames } from '@enkryptcom/types';

// Fork: a coin carrying runes would be spent as plain BTC, and by protocol
// default its runes would go to the recipient. MEW, which already sees these
// addresses for the ordinals filter, says whether an address holds any runes
// (a count, nothing more). Only then is Unisat's wallet API asked which coins
// carry them, so Unisat learns nothing about addresses without runes. Anything
// unexpected rejects: Send blocks rather than spending blind.

const CountEndpoint = 'https://partners.mewapi.io/ordinals/';
const CoinsEndpoint = 'https://wallet-api.unisat.io/v5/runes/';
const CACHE_TTL = 60 * 1000;
const MAX_ITEMS = 100;

const supportedNetworks = [NetworkNames.Bitcoin];

interface RuneBalance {
  runeid: string;
  amount: string;
}

interface RuneCoin {
  txid: string;
  vout: number;
  runes: RuneBalance[];
}

const lookupFailed = () => new Error("Unknown error, can't retrieve runes");

const countRunes = async (
  address: string,
  networkName: string,
): Promise<number> => {
  const json = await cacheFetch(
    {
      url: `${CountEndpoint}${networkName.toLowerCase()}/runes/list?address=${address}&cursor=0&size=1`,
    },
    CACHE_TTL,
  );
  if (json.code !== 0 || !Number.isInteger(json.data?.total))
    throw lookupFailed();
  return json.data.total;
};

const listRunes = async (address: string): Promise<RuneBalance[]> => {
  const runes: RuneBalance[] = [];
  for (;;) {
    const json = await cacheFetch(
      {
        url: `${CoinsEndpoint}list?address=${address}&cursor=${runes.length}&size=${MAX_ITEMS}`,
      },
      CACHE_TTL,
    );
    const items = json.data?.list;
    if (json.code !== 0 || !Array.isArray(items)) throw lookupFailed();
    runes.push(...items);
    if (runes.length >= json.data.total) return runes;
    if (!items.length) throw lookupFailed();
  }
};

const coinsWithRune = async (
  address: string,
  rune: RuneBalance,
): Promise<RuneCoin[]> => {
  const json = await cacheFetch(
    {
      url: `${CoinsEndpoint}utxos?address=${address}&runeid=${encodeURIComponent(rune.runeid)}`,
    },
    CACHE_TTL,
  );
  if (json.code !== 0 || !Array.isArray(json.data)) throw lookupFailed();
  const coins: RuneCoin[] = json.data;
  // This list stops at 500 coins and has no paging, so a short list only shows
  // in the sum. Missing a coin would spend its runes.
  const found = coins.reduce(
    (sum, coin) =>
      coin.runes
        .filter(r => r.runeid === rune.runeid)
        .reduce((s, r) => s + BigInt(r.amount), sum),
    BigInt(0),
  );
  if (found !== BigInt(rune.amount)) throw lookupFailed();
  return coins;
};

/** The outpoints (txid:vout) at this address that carry runes. */
export const getRuneCoins = async (
  address: string,
  networkName: string,
): Promise<Set<string>> => {
  const outpoints = new Set<string>();
  if (!supportedNetworks.includes(networkName as NetworkNames))
    return outpoints;
  if ((await countRunes(address, networkName)) === 0) return outpoints;
  const runes = await listRunes(address);
  // MEW counted runes that Unisat can't show: don't guess which coins are safe.
  if (!runes.length) throw lookupFailed();
  for (const rune of runes) {
    (await coinsWithRune(address, rune)).forEach(coin =>
      outpoints.add(`${coin.txid}:${coin.vout}`),
    );
  }
  return outpoints;
};
