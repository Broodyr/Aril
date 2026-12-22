import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearStored } from '@/libs/common/tests/memory-browser-storage';
import NetworksState from '.';

vi.mock(
  '@/libs/common/browser-storage',
  () => import('@/libs/common/tests/memory-browser-storage'),
);

describe('NetworksState', () => {
  beforeEach(clearStored);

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
