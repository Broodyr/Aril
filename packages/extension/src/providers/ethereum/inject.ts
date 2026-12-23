import EventEmitter from 'eventemitter3';
import { handleIncomingMessage } from './libs/message-handler';
import {
  EthereumRequest,
  EthereumResponse,
  JsonRpcRequest,
  CallbackFunction,
} from './types';
import {
  ProviderName,
  ProviderOptions,
  ProviderType,
  ProviderInterface,
  SendMessageHandler,
  EIP6963ProviderInfo,
  EIP6963Events,
} from '@/types/provider';
import { PageSettingsType } from '@/libs/settings-state/types';
import { WALLET_ICON } from '@/libs/wallet-icon';
import { EnkryptWindow } from '@/types/globals';
import { v4 as randomUUID } from 'uuid';
import { PageMethods } from '@/types/messenger';

export class Provider extends EventEmitter implements ProviderInterface {
  chainId: string | null;
  networkVersion: string;
  isEnkrypt: boolean;
  isMetaMask: boolean;
  selectedAddress: string | null;
  connected: boolean;
  name: ProviderName;
  type: ProviderType;
  version: string = __VERSION__;
  autoRefreshOnNetworkChange = false;
  sendMessageHandler: SendMessageHandler;
  constructor(options: ProviderOptions) {
    super();
    this.chainId = null; //deprecated
    this.networkVersion = '0x1'; //deprecated
    this.isEnkrypt = true;
    this.isMetaMask = true;
    this.selectedAddress = null; //deprecated
    this.connected = true;
    this.name = options.name;
    this.type = options.type;
    this.version = __VERSION__;
    this.sendMessageHandler = options.sendMessageHandler;
  }
  async request(request: EthereumRequest): Promise<EthereumResponse> {
    if (this.chainId === null) {
      await this.sendMessageHandler(
        this.name,
        JSON.stringify({
          method: 'eth_chainId',
        }),
      )
        .then(res => {
          this.chainId = res;
          this.networkVersion = Number(res).toString();
        })
        // the request itself may still work; the next one asks again
        .catch(console.error);
    }
    if (
      this.selectedAddress === null &&
      request.method === 'eth_requestAccounts'
    ) {
      return this.sendMessageHandler(this.name, JSON.stringify(request)).then(
        res => {
          this.selectedAddress = res[0];
          return res;
        },
      );
    }
    // Fork: rejects with the wallet's own error (a ProviderRpcError). Every
    // error used to read as the user's refusal, 4001.
    return this.sendMessageHandler(this.name, JSON.stringify(request));
  }
  enable(): Promise<any> {
    return this.request({ method: 'eth_requestAccounts' });
  }
  isConnected(): boolean {
    return this.connected;
  }
  //deprecated
  send(
    method: string | JsonRpcRequest,
    params?: Array<unknown> | CallbackFunction,
  ): Promise<EthereumResponse> | void {
    if ((method as JsonRpcRequest).method) {
      return this.sendAsync(
        method as JsonRpcRequest,
        params as CallbackFunction,
      );
    } else {
      return this.request({
        method: method as string,
        params: params as Array<unknown>,
      });
    }
  }
  // //deprecated
  sendAsync(data: JsonRpcRequest, callback: CallbackFunction): void {
    const { method, params } = data as EthereumRequest;
    this.request({ method, params }).then(
      res =>
        callback(null, {
          id: data.id,
          jsonrpc: '2.0',
          result: res,
        }),
      err => callback(err),
    );
  }
  handleMessage(msg: string): void {
    handleIncomingMessage(this, msg);
  }
}

const ProxyHandler = {
  proxymethods: ['request', 'sendAsync', 'send'],
  writableVars: ['autoRefreshOnNetworkChange'],
  ownKeys(target: Provider) {
    return Object.keys(target).concat(this.proxymethods);
  },
  set(target: Provider, name: keyof Provider, value: any) {
    if (!this.ownKeys(target).includes(name)) this.proxymethods.push(name);
    return Reflect.set(target, name, value);
  },
  getOwnPropertyDescriptor(target: Provider, name: keyof Provider) {
    return {
      value: this.get(target, name),
      configurable: true,
      writable: this.writableVars.includes(name),
      enumerable: true,
    };
  },
  get(target: Provider, prop: keyof Provider) {
    if (typeof target[prop] === 'function') {
      return (target[prop] as () => any).bind(target);
    }
    return target[prop];
  },
  has(target: Provider, name: keyof Provider) {
    return this.ownKeys(target).includes(name);
  },
};
const injectDocument = (
  document: EnkryptWindow | Window,
  options: ProviderOptions,
): void => {
  const provider = new Provider(options);
  const proxiedProvider = new Proxy(provider, ProxyHandler);
  document['enkrypt']['providers'][options.name] = provider;
  if (__IS_OPERA__) {
    (document as EnkryptWindow)[options.name] = proxiedProvider; // Opera expects you to inject immediately and their wallet switcher will handle conflicts
  }
  options
    .sendMessageHandler(
      ProviderName.enkrypt,
      JSON.stringify({ method: PageMethods.getSettings, params: [] }),
    )
    .then((settings: PageSettingsType) => {
      if (!settings.evm.inject.disabled)
        (document as EnkryptWindow)[options.name] = proxiedProvider; //proxy is needed due to web3js 1.3.0 callbackify issue. Used in superrare
    });
  const ENKRYPT_UUID_V4 = randomUUID();
  // EIP-6963
  const eip6963AnnounceProvider = () => {
    const info: EIP6963ProviderInfo = {
      uuid: ENKRYPT_UUID_V4,
      icon: WALLET_ICON,
      name: 'Aril',
      // what sites remember the wallet by: a new one would drop their connections
      rdns: 'com.enkrypt',
    };
    document.dispatchEvent(
      new (window as any).CustomEvent(EIP6963Events.announce, {
        detail: { info, provider: proxiedProvider },
      }),
    );
  };
  document.addEventListener(EIP6963Events.request, () => {
    eip6963AnnounceProvider();
  });
  eip6963AnnounceProvider();
};
export default injectDocument;

// if anyone change anything in this file, please make sure to test it against superrare.com and app.multichain.org
