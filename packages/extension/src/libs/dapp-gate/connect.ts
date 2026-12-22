import { EnkryptAccount } from '@enkryptcom/types';
import { getCustomError, getError } from '@/libs/error';
import { ErrorCodes } from '@/providers/ethereum/types';
import openOnboard from '@/libs/utils/open-onboard';
import { throttle } from 'lodash';
import { GateContext, GatedProvider, unauthorized } from '.';

/** Opens the setup page for a wallet that has none yet, at most every 10 s. */
export const throttledOpenOnboard = throttle(() => openOnboard(), 10000);

// One connect popup at a time, whichever provider asks. A task that fails
// still lets the next one run.
let last: Promise<unknown> = Promise.resolve();
const enqueue = <T>(task: () => Promise<T>): Promise<T> => {
  const turn = last.then(task);
  last = turn.catch(() => undefined);
  return turn;
};

// A site often asks several times at once, so a refusal also answers the
// requests that were waiting behind it.
const REFUSAL_MS = 2000;
const refusals = new Map<string, { at: number; error: unknown }>();

/** Asks the user to connect the site unless it is connected, and returns the
 * accounts it may use on the network it asked on. */
export const connectSite = async <P extends GatedProvider>(
  {
    provider,
    site,
    network,
    getAccounts,
    isGone,
    popup,
  }: GateContext<P, unknown>,
  route: { path: string },
  popupParams: unknown[] = [],
): Promise<EnkryptAccount[]> => {
  if (!site.origin) throw unauthorized();
  const connected = await getAccounts();
  if (connected.length) return connected;
  if (!(await provider.KeyRing.isInitialized())) {
    throttledOpenOnboard();
    throw getCustomError('Enkrypt not initialized', ErrorCodes.internal);
  }
  return enqueue(async () => {
    // or its popup would come up over another page
    if (isGone()) throw getError(ErrorCodes.disconnected);
    const connectedMeanwhile = await getAccounts();
    if (connectedMeanwhile.length) return connectedMeanwhile;
    const key = [provider.namespace, network?.name, site.origin].join(' ');
    const refusal = refusals.get(key);
    if (refusal && Date.now() - refusal.at < REFUSAL_MS) throw refusal.error;
    refusals.delete(key);
    // A new wallet has no accounts until it is unlocked for the first time, so
    // there would be nothing to connect. Otherwise connecting needs no password.
    const isNew = !(await provider.KeyRing.getAccounts()).length;
    try {
      await popup(route, popupParams, { unlock: isNew });
    } catch (error) {
      if ((error as { code?: number })?.code === ErrorCodes.userRejected)
        refusals.set(key, { at: Date.now(), error });
      throw error;
    }
    // what was approved, not what the popup says
    const accounts = await getAccounts();
    if (!accounts.length) throw unauthorized();
    return accounts;
  });
};
