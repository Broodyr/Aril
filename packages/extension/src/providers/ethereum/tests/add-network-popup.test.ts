import { describe, expect, it, vi } from 'vitest';
import { createApp, ref } from 'vue';

const { state } = vi.hoisted(() => ({
  bytes: (globalThis.Uint8Array = Object.getPrototypeOf(Buffer)),
  state: { options: {} as any, answers: [] as any[], saved: [] as any[] },
}));
vi.mock('webextension-polyfill', () => ({ default: {} }));
vi.mock('@/libs/window-promise', () => ({
  WindowPromiseHandler: async () => ({
    Request: ref({ params: [JSON.stringify(state.options)] }),
    Resolve: ref((answer: any) => state.answers.push(answer)),
    options: {
      origin: 'https://dapp.example',
      site: 'dapp.example',
      title: '',
      faviconURL: '',
      url: '',
    },
  }),
}));
vi.mock('@/libs/custom-networks-state', () => ({
  default: class {
    getAllCustomEVMNetworks = async () => state.saved;
    addCustomNetwork = async (options: any) => state.saved.push(options);
  },
}));

import AddNetworkPopup from '../ui/wallet-add-ethereum-network.vue';

const open = async (chainID: string) => {
  state.answers.length = 0;
  state.options = {
    name: 'TEST',
    name_long: 'Test\u202Ework',
    node: 'https://rpc.example/v1',
    chainID,
    currencyName: 'TEST',
    currencyNameLong: 'Test',
  };
  const page = document.createElement('div');
  createApp(AddNetworkPopup).mount(page);
  await vi.waitFor(() => expect(page.textContent).toContain('rpc.example'));
  const add = Array.from(page.querySelectorAll('a')).find(
    el => el.textContent!.trim() === 'Add Network',
  )!;
  await vi.waitFor(() =>
    expect(add.classList.contains('disabled')).toBe(false),
  );
  add.dispatchEvent(new MouseEvent('click'));
  await vi.waitFor(() => expect(state.answers).toHaveLength(1));
  return page.textContent!;
};

describe('add network popup', () => {
  it('shows the server and chain ID it saves', async () => {
    const text = await open('0x9999');
    expect(text).toContain('https://rpc.example/v1');
    expect(text).toContain('39321 (0x9999)');
    expect(text).toContain('Test\\u{202E}work');
    expect(state.saved).toMatchObject([{ chainID: '0x9999' }]);
    expect(state.answers).toEqual([{ result: 'null' }]);
  });

  it('saves nothing that is a built-in network', async () => {
    state.saved.length = 0;
    await open('0x1');
    expect(state.saved).toEqual([]);
    expect(state.answers[0].error).toBeTruthy();
  });
});
