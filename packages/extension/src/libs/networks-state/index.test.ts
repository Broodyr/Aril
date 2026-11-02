import { describe, expect, it, vi } from 'vitest';
import NetworksState from '.';

vi.mock('../common/browser-storage', () => ({
  default: class {
    #data = new Map<string, unknown>();
    async get(key: string) {
      return this.#data.get(key);
    }
    async set(key: string, value: unknown) {
      this.#data.set(key, value);
    }
  },
}));

describe('NetworksState', () => {
  it('starts a new wallet with nothing pinned', async () => {
    const state = new NetworksState();
    expect(await state.getPinnedNetworkNames()).toEqual([]);
    expect(await state.getPinnedNetworkNames()).toEqual([]);
  });

  it('keeps the networks you pin, in order', async () => {
    const state = new NetworksState();
    await state.getPinnedNetworkNames();
    await state.setNetworkStatus('BITCOIN', true);
    await state.setNetworkStatus('ETH', true);
    await state.setNetworkStatus('BITCOIN', false);
    expect(await state.getPinnedNetworkNames()).toEqual(['ETH']);
  });
});
