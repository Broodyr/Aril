import { BaseNetwork } from '@/types/base-network';
import getRequestProvider, { RequestClass } from '@enkryptcom/request';
import Networks from './networks';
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
import { EvmNetwork } from './types/evm-network';
class EthereumProvider
  extends EventEmitter
  implements BackgroundProviderInterface
{
  network: EvmNetwork;
  requestProvider: RequestClass;
  middlewares: MiddlewareFunction[] = [];
  namespace: string;
  KeyRing: PublicKeyRing;
  UIRoutes = UIRoutes;
  toWindow: (message: string) => void;
  constructor(
    toWindow: (message: string) => void,
    network: EvmNetwork = Networks.ethereum,
  ) {
    super();
    this.network = network;
    this.toWindow = toWindow;
    this.setMiddleWares();
    this.requestProvider = getRequestProvider(network.node, this.middlewares);
    this.requestProvider.on('notification', (notif: any) => {
      this.sendNotification(JSON.stringify(notif));
    });
    this.namespace = ProviderName.ethereum;
    this.KeyRing = new PublicKeyRing();
  }
  private setMiddleWares(): void {
    this.middlewares = [createGate(this, Methods, siteAccess)];
  }
  setRequestProvider(network: BaseNetwork): void {
    const prevURL = new URL(this.network.node);
    const newURL = new URL(network.node);
    this.network = network as EvmNetwork;
    if (prevURL.protocol === newURL.protocol)
      this.requestProvider.changeNetwork(network.node);
    else
      this.requestProvider = getRequestProvider(network.node, this.middlewares);
  }
  async isPersistentEvent(request: ProviderRPCRequest): Promise<boolean> {
    if (request.method === 'eth_subscribe') return true;
    return false;
  }
  async sendNotification(notif: string): Promise<void> {
    return this.toWindow(notif);
  }
  request(request: ProviderRPCRequest): Promise<OnMessageResponse> {
    return this.requestProvider
      .request(request)
      .then(res => ({ result: JSON.stringify(res ?? null) }))
      .catch(e => ({ error: JSON.stringify(toProviderError(e)) }));
  }
  getUIPath(page: string): string {
    return GetUIPath(page, this.namespace);
  }
}
export default EthereumProvider;
