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
    this.requestProvider = this.connectTo(network.node);
    this.namespace = ProviderName.ethereum;
    this.KeyRing = new PublicKeyRing();
  }
  private setMiddleWares(): void {
    this.middlewares = [createGate(this, Methods, siteAccess)];
  }
  private connectTo(node: string): RequestClass {
    const client = getRequestProvider(node, this.middlewares);
    client.on('notification', (notif: any) => {
      // one that comes late is about the network from before
      if (client === this.requestProvider)
        this.sendNotification(JSON.stringify(notif));
    });
    return client;
  }
  setRequestProvider(network: BaseNetwork): void {
    const prevURL = new URL(this.network.node);
    const newURL = new URL(network.node);
    this.network = network as EvmNetwork;
    if (prevURL.protocol === newURL.protocol)
      this.requestProvider.changeNetwork(network.node);
    else {
      // an HTTP and a WebSocket node need clients of their own
      const { isDisconnected } = this.requestProvider;
      this.requestProvider.disconnect();
      this.requestProvider = this.connectTo(network.node);
      // the page is gone already, and so nobody would end this one
      if (isDisconnected) this.requestProvider.disconnect();
    }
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
