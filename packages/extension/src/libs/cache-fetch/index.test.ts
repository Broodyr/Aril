// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import cacheFetch from '.';
import { clearStored } from '@/libs/common/tests/memory-browser-storage';

vi.mock(
  '@/libs/common/browser-storage',
  () => import('@/libs/common/tests/memory-browser-storage'),
);

const DAY = 24 * 60 * 60 * 1000;
const url = 'https://list.example/all';
const check = (json: any) => {
  if (!Array.isArray(json?.list)) throw new Error('Not a list');
};
const answer = (body: unknown, status = 200) =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
  });
const good = { list: [1] };
const fetched = vi.fn();

beforeEach(async () => {
  await clearStored();
  fetched.mockReset();
  vi.stubGlobal('fetch', fetched);
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const bad: [string, () => unknown][] = [
  ['an HTTP error', () => answer({ list: ['fake'] }, 503)],
  ['an error page', () => answer('<html>Bad gateway</html>', 502)],
  ['the wrong shape', () => answer({ message: 'busy' })],
  ['nothing', () => answer('null')],
  ['text that is not JSON', () => answer('<html>')],
  ['no connection', () => Promise.reject(new Error('offline'))],
];

describe('cacheFetch', () => {
  it('keeps a good answer for its time', async () => {
    fetched.mockImplementation(async () => answer(good));
    expect(await cacheFetch({ url, check }, 1000)).toEqual(good);
    expect(await cacheFetch({ url, check }, 1000)).toEqual(good);
    expect(fetched).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + 1001);
    await cacheFetch({ url, check }, 1000);
    expect(fetched).toHaveBeenCalledTimes(2);
  });

  it.each(bad)('fails on %s, and asks again', async (_name, reply) => {
    fetched.mockImplementationOnce(async () => reply());
    await expect(cacheFetch({ url, check })).rejects.toThrow();
    fetched.mockImplementationOnce(async () => answer(good));
    expect(await cacheFetch({ url, check })).toEqual(good);
  });

  it.each(bad)('has the old answer left after %s', async (_name, reply) => {
    fetched.mockImplementationOnce(async () => answer(good));
    await cacheFetch({ url, check, keepOld: true });
    vi.setSystemTime(Date.now() + 2 * DAY);
    fetched.mockImplementation(async () => reply());
    expect(await cacheFetch({ url, check, keepOld: true })).toEqual(good);
    await expect(cacheFetch({ url, check })).rejects.toThrow();
  });

  it('does not wait forever', async () => {
    fetched.mockImplementation(() => new Promise(() => {}));
    const lookup = cacheFetch({ url, check, timeout: 5000 });
    const outcome = expect(lookup).rejects.toThrow(
      'No answer from list.example',
    );
    await vi.waitFor(() => expect(fetched).toHaveBeenCalled());
    await vi.advanceTimersByTimeAsync(5000);
    await outcome;
  });

  it('does not use a bad answer an earlier version kept', async () => {
    fetched.mockImplementationOnce(async () => answer({ message: 'busy' }));
    await cacheFetch({ url }); // no check: it is kept
    fetched.mockImplementationOnce(async () => answer(good));
    expect(await cacheFetch({ url, check })).toEqual(good);
  });

  it('never keeps an HTTP error, also without a check', async () => {
    fetched.mockImplementationOnce(async () => answer({ message: 'no' }, 429));
    expect(await cacheFetch({ url })).toEqual({ message: 'no' });
    fetched.mockImplementationOnce(async () => answer(good));
    expect(await cacheFetch({ url })).toEqual(good);
  });
});
