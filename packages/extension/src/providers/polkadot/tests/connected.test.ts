import { expect, it, vi } from 'vitest';
import { connected } from '../libs/connected';

const fake = (isConnected: boolean | undefined) => {
  let onConnect = () => {};
  const api = {
    isConnected,
    isReady: Promise.resolve(),
    once: (_event: string, run: () => void) => (onConnect = run),
  };
  return {
    api,
    network: { name_long: 'Chain', api: async () => ({ api }) } as any,
    connect: () => onConnect(),
  };
};

it('waits for a connection that was lost', async () => {
  const { api, network, connect } = fake(false);
  let isThere = false;
  const waiting = connected(network).then(found => {
    isThere = true;
    return found;
  });
  await new Promise(resolve => setTimeout(resolve, 20));
  expect(isThere).toBe(false);
  connect();
  expect(await waiting).toBe(api);
});

it('does not wait while there is one', async () => {
  const { api, network } = fake(true);
  expect(await connected(network)).toBe(api);
});

it('gives up in the end', async () => {
  vi.useFakeTimers();
  const waiting = expect(connected(fake(false).network)).rejects.toThrow(
    'No connection to Chain',
  );
  await vi.advanceTimersByTimeAsync(20_000);
  await waiting;
  vi.useRealTimers();
});
