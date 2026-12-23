import sendUsingInternalMessengers from '@/libs/messenger/internal-messenger';
import { InternalMethods } from '@/types/messenger';
import { ProviderName } from '@/types/provider';
import { siteApprovals } from './site-approvals';

/**
 * Fork: ends a site's access on every chain, then lets its pages know. Its
 * access ends here, so it doesn't depend on whether they can be told.
 */
export const disconnectSite = async (origin: string): Promise<void> => {
  const connected: ProviderName[] = [];
  const results = await Promise.allSettled(
    Object.entries(siteApprovals).map(async ([provider, Approvals]) => {
      const approvals = new Approvals();
      const wasConnected = await approvals.isConnected(origin);
      await approvals.deleteState(origin);
      if (wasConnected) connected.push(provider as ProviderName);
    }),
  );
  if (connected.length)
    sendUsingInternalMessengers({
      method: InternalMethods.siteDisconnected,
      params: [origin, connected],
    })
      .then(({ error }) => error && console.error(error))
      .catch(console.error);
  const failed = results.find(({ status }) => status === 'rejected');
  if (failed) throw (failed as PromiseRejectedResult).reason;
};
