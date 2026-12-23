import { afterEach, beforeAll, beforeEach, expect, vi } from 'vitest';
import { App, createApp, defineComponent, h, reactive } from 'vue';
import { createPinia } from 'pinia';
import { createMemoryHistory, createRouter, RouterView } from 'vue-router';
import { EnkryptAccount, WalletType } from '@enkryptcom/types';
import * as filters from '@action/utils/filters';
import BackgroundHandler from '@/libs/background';
import { clearStored } from '@/libs/common/tests/memory-browser-storage';
import BrowserStorage from '@/libs/common/browser-storage';
import { getAccountsByNetworkName } from '@/libs/utils/accounts';
import { InternalStorageNamespace } from '@/types/provider';
import { forgetHDScan } from '@/providers/bitcoin/libs/hd-account';
import { forgetHang } from '@/providers/bitcoin/libs/api-fallback';
import bitcoinNetworks from '@/providers/bitcoin/networks';
import ActivityState from '@/libs/activity-state';
import { portfolioCache } from '@/libs/portfolio';
import { InternalMethods } from '@/types/messenger';
import { BaseNetwork } from '@/types/base-network';
import { ProviderName } from '@/types/provider';
import {
  startSubstrateNode,
  SubstrateNode,
} from '@/providers/polkadot/tests/fake-node';
import SendEthereum from '@/providers/ethereum/ui/send-transaction/index.vue';
import SendBitcoin from '@/providers/bitcoin/ui/send-transaction/index.vue';
import SendPolkadot from '@/providers/polkadot/ui/send-transaction/index.vue';
import SendSolana from '@/providers/solana/ui/send-transaction/index.vue';
import ConfirmEthereum from '@/providers/ethereum/ui/send-transaction/verify-transaction/index.vue';
import ConfirmBitcoin from '@/providers/bitcoin/ui/send-transaction/verify-transaction/index.vue';
import ConfirmPolkadot from '@/providers/polkadot/ui/send-transaction/verify-transaction/index.vue';
import ConfirmSolana from '@/providers/solana/ui/send-transaction/verify-transaction/index.vue';
import { fromBase } from '@enkryptcom/utils';
import { NATIVE, startWorld, World } from './nodes';

// The real send and confirm screens of all four chains, one after the other as
// in the wallet, with the real keyring and libraries. Only the servers are
// pretend (`world`, `substrate`). Import this file before anything else.

const { state } = vi.hoisted(() => {
  // jsdom brings its own binary types, which the crypto libraries refuse
  globalThis.Uint8Array = Object.getPrototypeOf(Buffer);
  globalThis.ArrayBuffer = Buffer.alloc(1).buffer.constructor as any;
  (globalThis as any).__PREFILL_PASSWORD__ = '';
  (globalThis as any).__IS_DEV__ = false;
  const state = {
    background: null as any,
    world: null as any,
    substrate: null as any,
    /** what the keyring was asked to sign, and with which account */
    signed: [] as { payload: string; address: string; path?: any }[],
  };
  // for good: some libraries keep the `fetch` they first see
  globalThis.fetch = ((...args: any[]) => {
    if (!state.world) throw new Error('No test may reach the internet');
    return state.world.fetch(...args);
  }) as any;
  return { state };
});

vi.mock('webextension-polyfill', () => ({
  default: {
    tabs: { create: async () => {}, get: async () => ({}) },
    runtime: {
      getURL: (path: string) => path,
      getManifest: () => ({ manifest_version: 3 }),
    },
  },
}));
vi.mock(
  '@/libs/common/browser-storage',
  () => import('@/libs/common/tests/memory-browser-storage'),
);
vi.mock('@/libs/messenger/internal-messenger', () => ({
  default: (request: any) => {
    if (request.method === 'enkrypt_sign_hash')
      state.signed.push({
        payload: request.params[0],
        address: request.params[1].address,
        path: request.params[1].addressPath,
      });
    return state.world.serve('keyring', request.method, () =>
      state.background.internalHandler({ message: JSON.stringify(request) }),
    );
  },
}));
vi.mock('@/providers', () => ({ default: {} }));
vi.mock('@/providers/bitcoin/libs/hd-account', async original => ({
  ...((await original()) as any),
  isHDAccountUsed: async () => false,
}));
// the real encryption, with a password step that takes no time
vi.mock('ethereum-cryptography/scrypt', async original => {
  const { scrypt } = (await original()) as any;
  return {
    scrypt: (password: any, salt: any, _n: number, ...rest: any[]) =>
      scrypt(password, salt, 1024, ...rest),
  };
});
// can't be loaded outside the build
vi.mock('@solana-developers/helpers', () => ({
  getSimulationComputeUnits: async () => 27_000,
}));
// web3 brings its own HTTP and WebSocket clients
vi.mock('web3-eth', async original => {
  const { default: Web3Eth } = (await original()) as any;
  const answer = async ({ id, method, params }: any) => {
    try {
      const result = await state.world.evmRpc(method, params);
      return { jsonrpc: '2.0', id, result };
    } catch (e: any) {
      if (e.code === undefined) throw e;
      return {
        jsonrpc: '2.0',
        id,
        error: { code: e.code, message: e.message },
      };
    }
  };
  const provider = {
    send: (payload: any, done: (e: unknown, answer?: unknown) => void) => {
      (Array.isArray(payload)
        ? Promise.all(payload.map(answer))
        : answer(payload)
      ).then(
        a => done(null, a),
        e => done(e),
      );
    },
  };
  return {
    default: class extends Web3Eth {
      constructor(node?: unknown) {
        super(node ? provider : undefined);
      }
    },
  };
});
vi.mock('@polkadot/api', async original => {
  const { substrateProvider } =
    await import('@/providers/polkadot/tests/fake-node');
  return {
    ...((await original()) as any),
    WsProvider: substrateProvider((method, params) =>
      state.world.serve(`dot ${method}`, params, () =>
        state.substrate.answer(method, params),
      ),
    ),
  };
});
// the same waits, only shorter
vi.mock('@/providers/common/libs/send/waits', () => ({
  NAME_WAIT: 40,
  TERMS_WAIT: 15,
  PATIENCE: 1500,
  LONG_PATIENCE: 1500,
  TESTNET_PATIENCE: 1500,
  BROADCAST_PATIENCE: 600,
  FIRST_PATIENCE: 200,
  REQUEST_PATIENCE: 300,
  SEEN_PATIENCE: 100,
  SEEN_GAP: 20,
  DONE_STAY: 4500,
}));
vi.mock('@/libs/name-resolver', () => ({
  GenericNameResolver: class {
    resolveName = (name: string, coins: string[]) => {
      state.world.askedCoins = coins;
      return state.world.serve(
        'name',
        name,
        () => state.world.names[name] ?? null,
      );
    };
  },
}));

export let world: World;
export let substrate: SubstrateNode;
export const signed = state.signed;

export const PHRASE =
  'test test test test test test test test test test test junk';
const PASSWORD = 'a long password';
const ask = async (method: InternalMethods, ...params: unknown[]) => {
  const { result, error } = await state.background.internalHandler({
    message: JSON.stringify({ method, params }),
  });
  if (error) throw new Error(error.message);
  return JSON.parse(result);
};

export const pause = (ms = 0) =>
  new Promise(resolve => setTimeout(resolve, ms));
/** Until nothing has been asked, and nothing was waiting, for a while. */
export const settle = async (quiet = 90) => {
  const since = Date.now();
  do await pause(10);
  while (
    world.open > 0 ||
    Date.now() - Math.max(world.lastAsked, since) < quiet
  );
};

const screens: Record<string, [any, any]> = {
  [ProviderName.ethereum]: [SendEthereum, ConfirmEthereum],
  [ProviderName.bitcoin]: [SendBitcoin, ConfirmBitcoin],
  [ProviderName.polkadot]: [SendPolkadot, ConfirmPolkadot],
  [ProviderName.solana]: [SendSolana, ConfirmSolana],
};

// jsdom doesn't draw the accounts' pictures
HTMLCanvasElement.prototype.getContext = (() => ({
  fillRect: () => {},
})) as any;
HTMLCanvasElement.prototype.toDataURL = () => 'data:,';

let apps: App[] = [];

export const accountsOf = (network: BaseNetwork): Promise<EnkryptAccount[]> =>
  getAccountsByNetworkName(network.name as any);

export const activitiesOf = (network: BaseNetwork, address: string) =>
  new ActivityState().getAllActivities({
    address: network.displayAddress(address),
    network: network.name as any,
  });

/** What the header shows for an account, in coins. */
const headerBalance = (network: BaseNetwork, address: string) =>
  network.provider === ProviderName.ethereum
    ? fromBase(
        String(world.evm.balances[address.toLowerCase()]?.[NATIVE] ?? 0n),
        network.decimals,
      )
    : '~';

/** Shows one screen on its own, such as a dialog or a site's popup. */
export const mount = (component: any, props: Record<string, unknown> = {}) => {
  const page = document.createElement('div');
  document.body.append(page);
  const app = createApp(component, props);
  app.config.globalProperties.$filters = filters as any;
  app.config.warnHandler = () => {};
  app.use(createPinia()).mount(page);
  apps.push(app);
  const button = (name: string) =>
    Array.from(document.querySelectorAll<HTMLElement>('a.button, button')).find(
      el => el.textContent!.trim() === name,
    );
  return {
    text: () => document.body.textContent!.replace(/[\s\u00a0]+/g, ' ').trim(),
    isOn: (name: string) =>
      !!button(name) && !button(name)!.classList.contains('disabled'),
    press: async (name: string) => {
      button(name)!.click();
      await pause(30);
    },
  };
};

/** Opens Send as the assets view does. */
export const openSend = async (
  network: BaseNetwork,
  {
    token,
    query,
    from = 0,
  }: {
    token?: string;
    query?: Record<string, string>;
    from?: number;
  } = {},
) => {
  const accounts = await accountsOf(network);
  const accountInfo = reactive({
    activeAccounts: accounts,
    inactiveAccounts: [],
    selectedAccount: accounts[from],
    activeBalances: accounts.map(({ address }) =>
      headerBalance(network, address),
    ),
  });
  const [Send, Confirm] = screens[network.provider];
  const on = (component: any) =>
    defineComponent({
      setup: () => () => h(component, { network, accountInfo }),
    });
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'assets', component: { template: '<p>Assets</p>' } },
      {
        path: '/activity/:id?',
        name: 'activity',
        component: { template: '<p>Activity</p>' },
      },
      {
        path: '/send/:id/:tokenData?',
        name: 'send-transaction',
        component: on(Send),
      },
      {
        path: '/verify-transaction/:id?',
        name: 'verify-transaction',
        component: on(Confirm),
      },
    ],
  });
  await router.push('/');
  await router.push({
    name: 'send-transaction',
    params: {
      id: network.name,
      ...(token && { tokenData: JSON.stringify({ contract: token }) }),
    },
    query,
  });
  const root = document.createElement('div');
  root.id = 'app'; // dialogs open in it
  document.body.append(root);
  const page = document.createElement('div');
  root.append(page);
  const app = createApp(RouterView);
  app.config.globalProperties.$filters = filters as any;
  app.config.warnHandler = () => {};
  app.use(createPinia()).use(router).mount(page);
  apps.push(app);

  const all = (selector: string) =>
    Array.from(document.querySelectorAll<HTMLElement>(selector));
  const text = () =>
    document.body.textContent!.replace(/[\s\u00a0]+/g, ' ').trim();
  const button = (selector: string) =>
    all(`${selector} a.button`)[0] as HTMLElement | undefined;
  const type = async (field: HTMLInputElement, value: string) => {
    field.value = value;
    field.dispatchEvent(new Event('input', { bubbles: true }));
    await pause();
  };
  const field = (selector: string, index = 0) =>
    vi.waitFor(() => {
      const found = all(selector)[index] as HTMLInputElement;
      expect(found, `${selector} in ${text()}`).toBeTruthy();
      return found;
    }, 5000);
  const pick = async (selector: string, name: string) => {
    const item = await vi.waitFor(() => {
      const found = all(selector).find(el => el.textContent!.includes(name));
      expect(found, `${name} in ${text()}`).toBeTruthy();
      return found!;
    }, 5000);
    item.click();
    await pause();
  };

  return {
    router,
    accounts,
    accountInfo,
    text,
    all,
    route: () => router.currentRoute.value,
    /** the recipient's field, as it is when it has the cursor */
    recipient: async () => {
      const input = await field('.send-address-input input', 1);
      input.dispatchEvent(new Event('focus'));
      await pause();
      const { value } = input;
      input.dispatchEvent(new Event('blur'));
      await pause();
      return value;
    },
    setTo: async (value: string) =>
      type(await field('.send-address-input input', 1), value),
    setAmount: async (value: string) =>
      type(await field('.send-input-amount input'), value),
    amount: () =>
      (all('.send-input-amount input')[0] as HTMLInputElement).value,
    max: async () => {
      (await field('.send-input-amount__max')).click();
      await pause();
    },
    pickFrom: (name: string) =>
      pick('.send-from-contacts-list .send-address-item', name),
    pickToken: async (name: string) => {
      (await field('.send-token-select')).click();
      await pick('.assets-select-list__token, .assets-select-list a', name);
    },
    pickFee: async (title: string) => {
      (await field('.send-fee-select')).click();
      await pick('.transaction-fee-item', title);
    },
    setRate: async (rate: string) => {
      (await field('.send-fee-select')).click();
      await type(await field('#send-fee-rate-input'), rate);
      all('.send-fee-rate__apply')[0].click();
      await pause();
    },
    /** whether Send can be pressed */
    isOn: () => {
      const send = button('.send-transaction__buttons-send');
      return (
        !!send &&
        /^Send|^Review/.test(send.textContent!.trim()) &&
        !send.classList.contains('disabled')
      );
    },
    pressSend: async () => {
      button('.send-transaction__buttons-send')?.click();
      await pause(30);
    },
    isConfirming: () => router.currentRoute.value.name === 'verify-transaction',
    /** what the confirm screen shows */
    confirmText: () =>
      all('.verify-transaction')[0]?.textContent!.replace(/[\s\u00a0]+/g, ' '),
    pressConfirm: async () => {
      button('.verify-transaction__buttons-send')!.click();
      await pause(30);
    },
    button,
  };
};
export type Page = Awaited<ReturnType<typeof openSend>>;

/**
 * Holds back the answers to some questions. Give it what to hold, by the
 * question's name; `let` answers the ones held so far, or some of them.
 */
const holds: { release: () => void }[] = [];
export const hold = (match: RegExp | ((what: string, p: any) => boolean)) => {
  const held: { what: string; params: any; go: () => void }[] = [];
  const before = world.before;
  let isHolding = true;
  world.before = async (what, params) => {
    const isIt =
      typeof match === 'function' ? match(what, params) : match.test(what);
    if (isHolding && isIt) {
      world.open--; // so that `settle` doesn't wait for it
      await new Promise<void>(go => held.push({ what, params, go }));
      world.open++;
    }
    return before?.(what, params);
  };
  const holding = {
    held,
    /** answers those held, and holds no more */
    release: () => {
      isHolding = false;
      held.splice(0).forEach(({ go }) => go());
    },
    /** answers one of them */
    let: (i = 0) => held.splice(i, 1)[0]?.go(),
  };
  holds.push(holding);
  return holding;
};

/** Sends once everything asked has been answered, as someone in no hurry. */
export const sendCalmly = async (page: Page) => {
  await settle();
  expect(page.isOn(), page.text()).toBe(true);
  await page.pressSend();
  await vi.waitFor(() => expect(page.isConfirming()).toBe(true), 5000);
  await settle();
  const shown = page.confirmText();
  await page.pressConfirm();
  await settle();
  return shown;
};

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

beforeAll(async () => {
  await clearStored();
  world = state.world = startWorld();
  substrate = state.substrate = startSubstrateNode();
  state.background = new BackgroundHandler();
  await ask(InternalMethods.createWallet, {
    mnemonic: PHRASE,
    password: PASSWORD,
  });
  await ask(InternalMethods.unlock, PASSWORD);
  const { default: eth } = await import('@/providers/ethereum/networks/eth');
  const { default: btc } = await import('@/providers/bitcoin/networks/bitcoin');
  const { default: ltc } =
    await import('@/providers/bitcoin/networks/litecoin');
  const { default: doge } =
    await import('@/providers/bitcoin/networks/dogecoin');
  const { default: dot } =
    await import('@/providers/polkadot/networks/polkadot');
  const { default: sol } = await import('@/providers/solana/networks/solana');
  for (const [network, name] of [
    [eth, 'EVM'],
    [btc, 'Bitcoin'],
    [ltc, 'Litecoin'],
    [doge, 'Dogecoin'],
    [dot, 'Substrate'],
    [sol, 'Solana'],
  ] as const)
    await ask(InternalMethods.saveNewAccount, {
      basePath: network.basePath,
      name: `${name} Account 2`,
      signerType: network.signer[0],
      walletType: WalletType.mnemonic,
    });
});
/** So that no test finds what an earlier one left. */
const forgetScans = async () => {
  await new BrowserStorage(InternalStorageNamespace.bitcoinHDState).clear();
  await new BrowserStorage(InternalStorageNamespace.bitcoinSpentCoins).clear();
  forgetHang();
  for (const network of [
    bitcoinNetworks.bitcoin,
    bitcoinNetworks.litecoin,
    bitcoinNetworks.dogecoin,
  ])
    for (const account of await accountsOf(network))
      forgetHDScan(account, network.networkInfo);
};
beforeEach(async () => {
  await forgetScans();
  // a transaction that an earlier test left pending can be the same as this one's
  await new BrowserStorage(InternalStorageNamespace.activityState).clear();
  world = state.world = startWorld();
  substrate = state.substrate = Object.assign(state.substrate, {
    accounts: {},
    sent: [],
    block: 1000,
  });
  state.signed.length = 0;
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(portfolioCache, 'get').mockReturnValue(undefined);
});
afterEach(async () => {
  apps.forEach(app => app.unmount());
  apps = [];
  document.body.textContent = '';
  // nothing may run on into the next test
  holds.splice(0).forEach(({ release }) => release());
  world.before = undefined;
  await settle(50);
  expect(world.strays).toEqual([]);
  vi.restoreAllMocks();
});
