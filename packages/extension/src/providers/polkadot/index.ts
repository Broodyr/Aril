import getRequestProvider, { RequestClass } from '@enkryptcom/request';
import { MiddlewareFunction, OnMessageResponse } from '@enkryptcom/types';
import { createGate } from '@/libs/dapp-gate';
import { toProviderError } from '@/libs/error';
import Methods from './methods';
import siteAccess from './libs/site-access';
import EventEmitter from 'eventemitter3';
import {
  BackgroundProviderInterface,
  ProviderName,
  ProviderRPCRequest,
} from '@/types/provider';
import GetUIPath from '@/libs/utils/get-ui-path';
import PublicKeyRing from '@/libs/keyring/public-keyring';
import UIRoutes from './ui/routes/names';
import { BaseNetwork } from '@/types/base-network';
class PolkadotProvider
  extends EventEmitter
  implements BackgroundProviderInterface
{
  requestProvider: RequestClass;
  middlewares: MiddlewareFunction[] = [];
  namespace: string;
  KeyRing: PublicKeyRing;
  UIRoutes = UIRoutes;
  toWindow: (message: string) => void;
  constructor(toWindow: (message: string) => void) {
    super();
    this.setMiddleWares();
    this.requestProvider = getRequestProvider('', this.middlewares);
    this.toWindow = toWindow;
    this.requestProvider.on('notification', (notif: any) => {
      this.sendNotification(JSON.stringify(notif));
    });
    this.namespace = ProviderName.polkadot;
    this.KeyRing = new PublicKeyRing();
  }
  private setMiddleWares(): void {
    this.middlewares = [createGate(this, Methods, siteAccess)];
  }
  setRequestProvider(network: BaseNetwork): void {
    this.requestProvider.disconnect();
    this.requestProvider.changeNetwork(network.node);
  }
  request(request: ProviderRPCRequest): Promise<OnMessageResponse> {
    return this.requestProvider
      .request(request)
      .then(res => ({ result: JSON.stringify(res ?? null) }))
      .catch(e => ({ error: JSON.stringify(toProviderError(e)) }));
  }
  async sendNotification(notif: string): Promise<void> {
    return this.toWindow(notif);
  }
  async isPersistentEvent(): Promise<boolean> {
    return false;
  }
  getUIPath(page: string): string {
    return GetUIPath(page, this.namespace);
  }
}
export default PolkadotProvider;
