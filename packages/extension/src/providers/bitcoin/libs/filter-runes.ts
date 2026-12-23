import { isHang, request } from './request';
import { NetworkNames } from '@enkryptcom/types';

// Fork: a coin carrying runes would be spent as plain BTC, and by protocol
// default its runes would go to the recipient. MEW, which already sees these
// addresses for the ordinals filter, says whether an address holds any runes
// (a count, nothing more). Only then is Unisat's wallet API asked which coins
// carry them, so Unisat learns nothing about addresses without runes. Anything
// unexpected rejects: Send blocks rather than spending blind. Nothing is cached:
// a stale "no runes" could spend a coin that has just arrived.

const CountEndpoint = 'https://partners.mewapi.io/ordinals/';
const CoinsEndpoint = 'https://wallet-api.unisat.io/v5/runes/';
const MAX_ITEMS = 100;
/** Unisat's coin list stops here for one rune, and has no paging. */
const COIN_LIST_LIMIT = 500;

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

export interface RuneCoins {
  /** the outpoints (txid:vout) known to carry runes */
  outpoints: Set<string>;
  /** more coins carry runes than the service can list: any coin here might */
  incomplete: boolean;
}

const lookupFailed = () => new Error("Unknown error, can't retrieve runes");

// One retry: MEW's proxy answers bursts of requests with a 5xx now and then.
const getJson = async (url: string) => {
  const res = await request(url).catch(e => {
    if (isHang(e)) throw e;
    return null;
  });
  if (res?.ok) return res.json();
  await new Promise(resolve => setTimeout(resolve, 500));
  return (await request(url)).json();
};

const countRunes = async (
  address: string,
  networkName: string,
): Promise<number> => {
  const json = await getJson(
    `${CountEndpoint}${networkName.toLowerCase()}/runes/list?address=${address}&cursor=0&size=1`,
  );
  if (json.code !== 0 || !Number.isInteger(json.data?.total))
    throw lookupFailed();
  return json.data.total;
};

const listRunes = async (address: string): Promise<RuneBalance[]> => {
  const runes: RuneBalance[] = [];
  for (;;) {
    const json = await getJson(
      `${CoinsEndpoint}list?address=${address}&cursor=${runes.length}&size=${MAX_ITEMS}`,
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
): Promise<{ coins: RuneCoin[]; complete: boolean }> => {
  const json = await getJson(
    `${CoinsEndpoint}utxos?address=${address}&runeid=${encodeURIComponent(rune.runeid)}`,
  );
  if (json.code !== 0 || !Array.isArray(json.data)) throw lookupFailed();
  const coins: RuneCoin[] = json.data;
  const found = coins.reduce(
    (sum, coin) =>
      coin.runes
        .filter(r => r.runeid === rune.runeid)
        .reduce((s, r) => s + BigInt(r.amount), sum),
    BigInt(0),
  );
  if (found === BigInt(rune.amount)) return { coins, complete: true };
  // A full list that falls short was cut off. Asking again won't help, so that
  // address is written off rather than blocking the whole account. Any other
  // mismatch may pass, so it blocks like a failed lookup.
  if (coins.length >= COIN_LIST_LIMIT) return { coins, complete: false };
  throw lookupFailed();
};

export const getRuneCoins = async (
  address: string,
  networkName: string,
): Promise<RuneCoins> => {
  const result: RuneCoins = { outpoints: new Set(), incomplete: false };
  if (!supportedNetworks.includes(networkName as NetworkNames)) return result;
  if ((await countRunes(address, networkName)) === 0) return result;
  const runes = await listRunes(address);
  // MEW counted runes that Unisat can't show: don't guess which coins are safe.
  if (!runes.length) throw lookupFailed();
  for (const rune of runes) {
    const { coins, complete } = await coinsWithRune(address, rune);
    coins.forEach(coin => result.outpoints.add(`${coin.txid}:${coin.vout}`));
    if (!complete) result.incomplete = true;
  }
  return result;
};
