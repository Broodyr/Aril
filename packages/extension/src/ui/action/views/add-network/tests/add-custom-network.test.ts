import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from 'vue';
import { createPinia } from 'pinia';

const { state } = vi.hoisted(() => ({
  bytes: (globalThis.Uint8Array = Object.getPrototypeOf(Buffer)),
  state: {
    chainIds: {} as Record<string, Promise<number>>,
    saved: [] as any[],
    pinned: [] as string[],
  },
}));
vi.mock('webextension-polyfill', () => ({ default: {} }));
vi.mock('web3-eth', () => ({
  default: class {
    constructor(private url: string) {}
    getChainId = () => state.chainIds[this.url];
  },
}));
vi.mock('@/libs/custom-networks-state', () => ({
  default: class {
    getAllCustomEVMNetworks = async () => state.saved;
    addCustomNetwork = async (options: any) => {
      state.saved.push(options);
      return `chain-${options.chainID}`;
    };
  },
}));
vi.mock('@/libs/networks-state', () => ({
  default: class {
    setNetworkStatus = async (name: string) => state.pinned.push(name);
    getPinnedNetworkNames = async () => [];
    getEnabledTestNetworks = async () => [];
  },
}));
vi.mock('@/libs/metrics', () => ({ trackNetwork: () => {} }));

import AddCustomNetwork from '../views/add-custom-network.vue';

const open = async () => {
  vi.stubGlobal('fetch', async () => new Response('[]'));
  const page = document.createElement('div');
  createApp(AddCustomNetwork, { close: () => {}, back: () => {} })
    .use(createPinia())
    .mount(page);
  const input = (placeholder: string) =>
    page.querySelector<HTMLInputElement>(`[placeholder="${placeholder}"]`)!;
  const type = (placeholder: string, text: string) => {
    input(placeholder).value = text;
    input(placeholder).dispatchEvent(new Event('input'));
  };
  const button = () => page.querySelector('.add-network__custom-button a')!;
  // the networks the wallet has are being read
  await new Promise(resolve => setTimeout(resolve, 20));
  type('Network Name', 'Mine');
  type('Symbol', 'ME');
  return {
    page,
    type,
    chainId: () => input('0').value,
    isOn: () => !button().classList.contains('disabled'),
    add: () => button().dispatchEvent(new MouseEvent('click')),
  };
};

beforeEach(() => {
  state.saved.length = 0;
  state.chainIds = {
    'https://new.example': Promise.resolve(0x9999),
    'https://eth.example': Promise.resolve(1),
  };
});

describe('adding a network by hand', () => {
  it('saves a new one, but not twice', async () => {
    const { page, type, isOn, add } = await open();
    expect(isOn()).toBe(false);
    type('RPC Url', 'https://new.example');
    await vi.waitFor(() => expect(isOn()).toBe(true));
    add();
    await vi.waitFor(() => expect(state.saved).toHaveLength(1));
    await vi.waitFor(() => expect(state.pinned).toEqual(['chain-0x9999']));
    expect(state.saved[0]).toMatchObject({
      chainID: '0x9999',
      name_long: 'Mine',
    });

    const again = await open();
    again.type('RPC Url', 'https://new.example');
    await vi.waitFor(() =>
      expect(again.page.textContent).toContain('already have'),
    );
    expect(again.isOn()).toBe(false);
    expect(page.textContent).not.toContain('already have');
  });

  it('refuses a server of a built-in network', async () => {
    const { page, type, isOn } = await open();
    type('RPC Url', 'https://eth.example');
    await vi.waitFor(() =>
      expect(page.textContent).toContain('already have this network: Ethereum'),
    );
    expect(isOn()).toBe(false);
  });

  it('refuses a chain ID that isn’t the server’s', async () => {
    const { page, type, isOn } = await open();
    type('RPC Url', 'https://eth.example');
    await vi.waitFor(() => expect(page.textContent).toContain('already have'));
    type('0', '39321');
    await vi.waitFor(() =>
      expect(page.textContent).toContain('says its chain ID is 1'),
    );
    expect(isOn()).toBe(false);
  });

  it('ignores the answer of an address typed before', async () => {
    let answer: (id: number) => void = () => {};
    state.chainIds['https://slow.example'] = new Promise(resolve => {
      answer = resolve;
    });
    const { type, isOn, chainId } = await open();
    type('RPC Url', 'https://slow.example');
    type('RPC Url', 'https://new.example');
    await vi.waitFor(() => expect(isOn()).toBe(true));
    answer(1);
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(chainId()).toBe('39321');
    expect(isOn()).toBe(true);
  });
});
