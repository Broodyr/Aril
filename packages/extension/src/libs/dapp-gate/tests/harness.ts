import { vi } from 'vitest';
import bs58 from 'bs58';
import {
  EnkryptAccount,
  NetworkNames,
  SignerType,
  WalletType,
} from '@enkryptcom/types';
import { hexToBuffer } from '@enkryptcom/utils';
import { getError } from '@/libs/error';
import { ErrorCodes } from '@/providers/ethereum/types';
import { ProviderName, ProviderType } from '@/types/provider';
import { clearStored } from '@/libs/common/tests/memory-browser-storage';
import * as fake from '@/libs/messenger/tests/fake-browser';

// Runs pages against the real background: the real page scripts, content
// script, message handler, providers and stored state. Only the edges are
// stand-ins: the browser's ports, the popup window, the keyring's accounts,
// and the networks' nodes.

export interface Popup {
  path: string;
  method: string;
  origin: string;
  site: string;
  params: any[];
  /** whether a locked wallet is unlocked first */
  unlock: boolean;
}
type PopupAnswer = { result?: string; error?: unknown } | undefined;

const { state } = vi.hoisted(() => ({
  state: {
    accounts: [] as any[],
    isInitialized: true,
    popups: [] as any[],
    answer: null as null | ((popup: any) => unknown),
    /** what the node answers, or `down` */
    node: null as null | 'down' | ((method: string, params: any) => any),
    nodeCalls: [] as string[],
    /** connections to WebSocket nodes, also those that ended */
    sockets: [] as any[],
    onboardings: 0,
    background: null as any,
  },
}));

vi.mock('webextension-polyfill', async () => ({
  default: (await import('@/libs/messenger/tests/fake-browser')).browser,
}));
vi.mock(
  '@/libs/common/browser-storage',
  () => import('@/libs/common/tests/memory-browser-storage'),
);
vi.mock('@/libs/keyring/keyring', () => ({ default: class {} }));
vi.mock('@/libs/keyring/public-keyring', () => ({
  default: class {
    isInitialized = async () => state.isInitialized;
    getAccounts = async (types?: SignerType[]) =>
      state.accounts.filter(a => !types || types.includes(a.signerType));
    getAccount = async (address: string) => {
      const account = state.accounts.find(a => a.address === address);
      if (!account) throw new Error('Address doesnt exists in the keyring');
      return account;
    };
  },
}));
vi.mock('@/libs/utils/open-onboard', () => ({
  default: () => state.onboardings++,
}));
vi.mock('@/libs/window-promise', () => ({
  WindowPromise: class {
    getResponse = async (
      path: string,
      message: string,
      unlock: boolean,
      signal: AbortSignal,
    ) => {
      const { method, options, params } = JSON.parse(message);
      const popup = {
        path: path.replace(/^.*\//, ''),
        method,
        origin: options?.origin,
        site: options?.site,
        params,
        unlock,
        signal,
      };
      state.popups.push(popup);
      return state.answer!(popup);
    };
  },
}));
vi.mock('isomorphic-ws', () => {
  class FakeSocket {
    static CLOSING = 2;
    readyState = 0;
    listeners: Record<string, ((event: any) => void)[]> = {};
    constructor(public url: string) {
      state.sockets.push(this);
      setTimeout(() => {
        if (state.node === 'down' || this.readyState) return;
        this.readyState = 1;
        this.emit('open', {});
      });
    }
    emit = (type: string, event: any) =>
      this.listeners[type]?.forEach(listener => listener(event));
    addEventListener = (type: string, listener: () => void) =>
      (this.listeners[type] ??= []).push(listener);
    removeEventListener = () => {};
    close = () => {
      this.readyState = 3;
    };
    send = (data: string) => {
      const { id, method, params } = JSON.parse(data);
      state.nodeCalls.push(method);
      const answer = (state.node as any)(method, params);
      setTimeout(() =>
        this.emit('message', {
          data: JSON.stringify({ jsonrpc: '2.0', id, ...answer }),
        }),
      );
    };
  }
  return { default: FakeSocket };
});

export { state };

const account = (
  name: string,
  address: string,
  signerType: SignerType,
  basePath = '',
  walletType = WalletType.mnemonic,
) =>
  ({
    name,
    address,
    publicKey: address,
    signerType,
    basePath,
    walletType,
    pathIndex: 0,
    isHardware: false,
  }) as EnkryptAccount;

const { secp256k1, secp256k1btc, ed25519sol, sr25519, ed25519 } = SignerType;
// Multiples of the curve's generator: valid public keys.
const POINTS = [
  '79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798',
  'c6047f9441ed7d6d3045406e95c07cd85c778e4b8cef3ca7abac09b95c709ee5',
  'f9308a019258c31049344f85f89d5229b531c845836f99b08601f113bce036f9',
  'e493dbf1c10d80f3581e4904930b1404cc6c13900ee0758474fa94abe8c4cd13',
  '774ae7f858a9411e5ef4246b70c65aac5649980be5c17891bbec17895da008cb',
];
export const wallet = {
  evm: account('Savings', `0x${'aa'.repeat(20)}`, secp256k1, "m/44'/60'/0'/0"),
  evmDapp: account('dApp', `0x${'bb'.repeat(20)}`, secp256k1, "m/44'/60'/0'/0"),
  btc: account('Bitcoin', `0x02${POINTS[0]}`, secp256k1btc, "m/84'/0'"),
  testnet: account('Testnet', `0x02${POINTS[1]}`, secp256k1btc, "m/84'/1'"),
  ltc: account('Litecoin', `0x02${POINTS[2]}`, secp256k1btc, "m/84'/2'"),
  doge: account('Dogecoin', `0x02${POINTS[3]}`, secp256k1btc, "m/84'/3'"),
  btcImported: account(
    'Imported',
    `0x03${POINTS[4]}`,
    secp256k1btc,
    '',
    WalletType.privkey,
  ),
  sol: account('Solana 1', `0x${'11'.repeat(32)}`, ed25519sol),
  sol2: account('Solana 2', `0x${'22'.repeat(32)}`, ed25519sol),
  dot: account(
    'Substrate 1',
    '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
    sr25519,
  ),
  dot2: account(
    'Substrate 2',
    '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty',
    ed25519,
  ),
};
export const solAddress = ({ address }: EnkryptAccount) =>
  bs58.encode(hexToBuffer(address));

export const declined = { error: getError(ErrorCodes.userRejected) };
export const answerWith = (value: unknown): PopupAnswer => ({
  result: JSON.stringify(value),
});

/** Which account each connect popup's user picks. */
export const picked: Record<string, EnkryptAccount> = {};

/** What the connect popups store and answer. */
const connectPopups: Record<string, (popup: Popup) => Promise<unknown>> = {
  // spelled like this in the routes
  'eth-conncet-dapp': async ({ origin }) => {
    const { default: State } =
      await import('@/providers/ethereum/libs/accounts-state');
    await new State().addApprovedAddress(picked.ethereum.address, origin);
    return [picked.ethereum.address];
  },
  'btc-connect-dapp': async ({ origin, params: [network] }) => {
    const { default: State } =
      await import('@/providers/bitcoin/libs/accounts-state');
    await new State().addApprovedAddress(
      picked[network].address,
      origin,
      network,
    );
    return [picked[network].address];
  },
  'sol-connect-dapp': async ({ origin }) => {
    const { default: State } =
      await import('@/providers/solana/libs/accounts-state');
    await new State().addApprovedAddress(picked.solana.address, origin);
    return [picked.solana.address];
  },
  'dot-accounts': async ({ origin }) => {
    const { default: State } =
      await import('@/providers/polkadot/libs/accounts-state');
    await new State().addApprovedDomain(origin);
    return true;
  },
};
export const isConnectPopup = ({ path }: Popup) => path in connectPopups;

/** The user who connects every site and approves every request. */
export const agreeable = async (popup: Popup): Promise<PopupAnswer> => {
  const connect = connectPopups[popup.path];
  return answerWith(connect ? await connect(popup) : 'approved');
};

export const node = (method: string): any => {
  if (method === 'eth_call') return { result: '0x01' };
  if (method === 'eth_chainId') return { result: '0x1' };
  return { error: { code: -32601, message: `${method} does not exist` } };
};

/** Starts the background anew, keeping what is stored. */
export const restartBackground = async () => {
  const { listen } = await import('@/libs/messenger/background');
  fake.endBackground();
  listen(Promise.resolve(await startBackground()));
};
export const startBackground = async () => {
  const { default: BackgroundHandler } = await import('@/libs/background');
  return (state.background = new BackgroundHandler());
};

export const reset = async () => {
  await clearStored();
  Object.assign(state, {
    accounts: Object.values(wallet),
    isInitialized: true,
    popups: [],
    answer: agreeable,
    node,
    nodeCalls: [],
    sockets: [],
    onboardings: 0,
  });
  pages.clear();
  fake.reset();
  Object.assign(picked, {
    ethereum: wallet.evmDapp,
    [NetworkNames.Bitcoin]: wallet.btc,
    [NetworkNames.BitcoinTest]: wallet.testnet,
    [NetworkNames.Litecoin]: wallet.ltc,
    [NetworkNames.Dogecoin]: wallet.doge,
    solana: wallet.sol,
  });
  vi.stubGlobal('fetch', async (_url: string, init: any) => {
    if (state.node === 'down') throw new TypeError('Failed to fetch');
    const { id, method, params } = JSON.parse(init.body);
    state.nodeCalls.push(method);
    const { status = 200, ...answer } = (state.node as any)(method, params);
    return {
      status,
      statusText: '',
      json: async () => ({ jsonrpc: '2.0', id, ...answer }),
    };
  });
  await restartBackground();
};

/** what each tab shows */
const pages = new Map<number, { window: fake.FakeWindow }>();
let lastPageTab = 0;

/** A page in a tab, with the wallet's own scripts in it. `sender` is what
 * the browser says of it besides. */
export const openPage = async (
  url: string | undefined,
  tabId = ++lastPageTab,
  sender: object = {},
) => {
  const { connectToWallet } = await import('@/libs/messenger/page');
  const { relay } = await import('@/libs/messenger/content');
  pages.get(tabId)?.window.fire('pagehide');
  const window = fake.createWindow();
  pages.set(tabId, { window });
  const tab = { id: tabId, windowId: 1, title: '', favIconUrl: '' };
  fake.tabs.set(tabId, { ...tab, url: url ?? '' });
  const runtime = fake.runtimeOf({ url, frameId: 0, tab, ...sender });
  window.owner = 'content';
  relay(window, runtime as any);
  window.owner = 'page';
  const { listen, sendMessageHandler } = connectToWallet(window);
  const { Provider: Ethereum } = await import('@/providers/ethereum/inject');
  const { Provider: Bitcoin } = await import('@/providers/bitcoin/inject');
  const { Provider: Solana } = await import('@/providers/solana/inject');
  const { Provider: Polkadot } = await import('@/providers/polkadot/inject');
  const options = { sendMessageHandler };
  const providers = {
    ethereum: new Ethereum({
      ...options,
      name: ProviderName.ethereum,
      type: ProviderType.evm,
    }),
    bitcoin: new Bitcoin({
      ...options,
      name: ProviderName.bitcoin,
      type: ProviderType.bitcoin,
    }),
    solana: new Solana({
      ...options,
      name: ProviderName.solana,
      type: ProviderType.solana,
    }),
    // its script keeps the sender in a variable of its own, one per page, so
    // here it is set again before each use
    polkadot: {
      enable: (dappName: string) =>
        new Polkadot({
          ...options,
          name: ProviderName.polkadot,
          type: ProviderType.substrate,
        }).enable(dappName),
      handleMessage: (message: string) =>
        new Polkadot({
          ...options,
          name: ProviderName.polkadot,
          type: ProviderType.substrate,
        }).handleMessage(message),
    },
  };
  /** what the wallet told the page's providers by itself */
  const told: { provider: string; message: any }[] = [];
  listen(({ provider, message }) => {
    told.push({ provider, message: JSON.parse(message) });
    (providers as any)[provider].handleMessage(message);
  });
  /** a raw message, as a page can send around the wallet's scripts */
  const send = (provider: string, method: unknown, params?: unknown) =>
    sendMessageHandler(
      provider as ProviderName,
      JSON.stringify({ method, params }),
    );
  const settings = (message: string) =>
    sendMessageHandler(ProviderName.enkrypt, message);
  return { ...providers, send, settings, tabId, window, runtime, told };
};
export type Page = Awaited<ReturnType<typeof openPage>>;

/** The answer, or what the page's request was rejected with. A request that
 * hangs fails its test. */
export const settle = <T>(request: Promise<T>): Promise<any> =>
  Promise.race([
    request.catch(e => e),
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error('never answered')), 3000),
    ),
  ]);
export const unauthorized = { code: ErrorCodes.unauthorized };
