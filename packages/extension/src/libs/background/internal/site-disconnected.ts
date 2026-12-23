import { siteApprovals } from '@/libs/utils/site-approvals';
import { MessageMethod } from '@/providers/ethereum/types';
import { InternalOnMessageResponse } from '@/types/messenger';
import { ProviderName } from '@/types/provider';
import { RPCRequestType } from '@enkryptcom/types';
import { PageProvider } from '../types';
import respond from './respond';

/** Tells a site's pages, in every tab, that they have no accounts any more.
 * `providersOf` finds what a page of that site uses for a chain. */
const siteDisconnected = (
  { params = [] }: RPCRequestType,
  providersOf: (origin: string, name: ProviderName) => PageProvider[],
): Promise<InternalOnMessageResponse> =>
  respond(async () => {
    const [origin, names] = params as [string, ProviderName[]];
    if (!origin || !Array.isArray(names))
      throw new Error('background: invalid params for a disconnected site');
    for (const name of names) {
      const Approvals = siteApprovals[name];
      // it may be connected again already
      if (!Approvals || (await new Approvals().isConnected(origin))) continue;
      for (const provider of providersOf(origin, name))
        provider.sendNotification(
          JSON.stringify({ method: MessageMethod.changeAddress, params: [] }),
        );
    }
  });

export default siteDisconnected;
