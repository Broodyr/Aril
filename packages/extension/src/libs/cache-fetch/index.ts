import { RequestOptions, StoredData } from './types';
import { fetchJson } from './fetch-json';
import BrowserStorage from '../common/browser-storage';
import { InternalStorageNamespace } from '@/types/provider';
import { keccak256 } from 'web3-utils';
const STORAGE_TTL = 1000 * 60 * 60 * 24;
const TIMEOUT = 30_000;
const TIMESTAMP = 'timestamp';

/** Once a day everything goes, so that old entries don't pile up. */
const cleanUp = async (storage: BrowserStorage) => {
  const cleaned = await storage.get(TIMESTAMP);
  if (cleaned && cleaned[TIMESTAMP] + STORAGE_TTL >= Date.now()) return;
  if (cleaned) await storage.clear();
  await storage.set(TIMESTAMP, { [TIMESTAMP]: Date.now() });
};

/** What was kept for a request, if it still passes for an answer. */
const readStored = async (
  storage: BrowserStorage,
  hash: string,
  check: RequestOptions['check'],
): Promise<{ time: number; json: any } | undefined> => {
  const stored: StoredData | null = await storage.get(hash);
  if (!stored) return undefined;
  try {
    const json = JSON.parse(stored.data);
    check?.(json);
    return { time: stored.timestamp, json };
  } catch {
    return undefined;
  }
};

/**
 * An answer from less than `ttl` ms ago, or else a new one. Only good answers
 * are kept. With `check` anything else is an error; without it, it is handed
 * back for the caller to judge.
 */
const cacheFetch = async (
  { url, post, headers, check, keepOld, timeout = TIMEOUT }: RequestOptions,
  ttl: number = STORAGE_TTL,
) => {
  const storage = new BrowserStorage(InternalStorageNamespace.cacheFetch);
  const hash = keccak256(JSON.stringify({ url, post, headers }));
  const stored = await readStored(storage, hash, check);
  if (stored && stored.time + ttl > Date.now()) return stored.json;

  const init: RequestInit = {};
  if (post) {
    init.method = 'POST';
    init.body = JSON.stringify(post);
  }
  if (headers) init.headers = headers;
  try {
    const { ok, status, json } = await fetchJson(url, init, timeout);
    if (check) {
      if (!ok) throw new Error(`${new URL(url).host} answered HTTP ${status}`);
      check(json);
    }
    if (ok && !json?.error)
      try {
        // only now, so that an outage never costs the last good answers
        await cleanUp(storage);
        await storage.set(hash, {
          timestamp: Date.now(),
          data: JSON.stringify(json),
        } satisfies StoredData);
      } catch (e) {
        console.error('Could not keep an answer', e);
      }
    return json;
  } catch (e) {
    if (keepOld && stored) return stored.json;
    throw e;
  }
};

export default cacheFetch;
