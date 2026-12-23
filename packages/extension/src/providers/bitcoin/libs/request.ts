import { REQUEST_PATIENCE } from '@/providers/common/libs/send/waits';
import { inTime } from '@/libs/utils/in-time';

// Fork: a server that takes a request and then never answers used to hang the
// wallet for good. Every question to a Bitcoin, Litecoin or Dogecoin server goes
// through here and has its own time limit, the reading of its answer included.
// Only broadcasts don't: a late answer to one still counts, and `Delivery` says
// meanwhile that the outcome isn't known.

class NoAnswer extends Error {}

/** Whether a request failed because nothing came in time. */
export const isHang = (e: unknown): boolean =>
  e instanceof NoAnswer || (e as Error)?.name === 'TimeoutError';

export const request = (
  url: string,
  init: RequestInit = {},
): Promise<Response> =>
  inTime(
    fetch(url, { ...init, signal: AbortSignal.timeout(REQUEST_PATIENCE) }),
    // the signal goes first where it can; it says so in its own way
    REQUEST_PATIENCE + 50,
    '',
  ).catch(e => {
    if (e?.message !== '') throw e;
    throw new NoAnswer(`No answer from ${new URL(url).host}`);
  });

/** One retry after a network error or a 5xx, which MEW's node returns now and
 * then under bursts of requests. A server that hangs isn't asked again. */
export const fetchWithRetry = async (url: string): Promise<Response> => {
  const res = await request(url).catch(e => {
    if (isHang(e)) throw e;
    return null;
  });
  if (res && res.status < 500) return res;
  await new Promise(resolve => setTimeout(resolve, 500));
  return request(url);
};
