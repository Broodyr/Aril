import type { ApiPromise } from '@polkadot/api';
import { inTime } from '@/libs/utils/in-time';
import type { SubstrateNetwork } from '../types/substrate-network';

const RECONNECT_TIMEOUT = 20_000;

/**
 * Fork: a chain's client, with its connection. One that is lost comes back by
 * itself after a few seconds; until then every question fails at once, so
 * "Try again" would have to be pressed at the right moment.
 */
export const connected = async (
  network: Pick<SubstrateNetwork, 'api' | 'name_long'>,
): Promise<ApiPromise> => {
  const { api } = (await network.api()) as { api: ApiPromise };
  if (api.isConnected === false)
    await inTime(
      new Promise<void>(resolve => api.once('connected', () => resolve())),
      RECONNECT_TIMEOUT,
      `No connection to ${network.name_long}`,
    );
  await api.isReady;
  return api;
};
