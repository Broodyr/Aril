// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ProviderName, ProviderRequestOptions } from '@/types/provider';
import { InternalMethods } from '@/types/messenger';
import SettingsState from '@/libs/settings-state';
import BackgroundHandler from '..';

const { tab, requests } = vi.hoisted(() => ({
  tab: { id: 7, url: '', title: '', favIconUrl: '' },
  requests: [] as { options: ProviderRequestOptions }[],
}));
vi.mock('webextension-polyfill', () => ({
  default: {
    tabs: { get: async () => ({ ...tab }) },
    runtime: { getManifest: () => ({ manifest_version: 3 }) },
  },
}));
vi.mock('@/libs/messenger/extension', () => ({ sendToWindow: vi.fn() }));
vi.mock('@/libs/keyring/keyring', () => ({ default: class {} }));
vi.mock('@/libs/persistent-events', () => ({ default: class {} }));
vi.mock('@/libs/common/browser-storage', async () => {
  const { Storage } = await import('@enkryptcom/storage');
  const { MemoryStorage } = await import('@enkryptcom/utils');
  const storage = new MemoryStorage();
  return {
    default: class extends Storage {
      constructor(namespace: string) {
        super(namespace, { storage });
      }
    },
  };
});
vi.mock('@/libs/domain-state', () => ({
  default: class {
    getStateByDomain = async () => ({});
  },
}));
vi.mock('@/libs/utils/networks', () => ({ getProviderNetworkByName: vi.fn() }));
vi.mock('@/providers', () => ({
  default: {
    ethereum: class {
      isPersistentEvent = async () => false;
      request = async (request: any) => {
        requests.push(request);
        return { result: '"ok"' };
      };
    },
  },
}));

const request = async (url?: string) => {
  await new BackgroundHandler().externalHandler({
    provider: ProviderName.ethereum,
    message: JSON.stringify({ method: 'eth_accounts', params: [] }),
    sender: { context: 'window', tabId: 7, url },
  });
  return requests[0].options;
};

beforeEach(() => {
  requests.length = 0;
  Object.assign(tab, {
    url: 'https://dapp.example/now',
    title: 'dApp',
    favIconUrl: 'https://dapp.example/icon.png',
  });
});

describe('site of a dApp request', () => {
  it('is the page that sent it', async () => {
    expect(await request('https://dapp.example/page')).toEqual({
      domain: 'dapp.example',
      url: 'https://dapp.example/page',
      title: 'dApp',
      faviconURL: 'https://dapp.example/icon.png',
      tabId: 7,
    });
  });

  it('stays the page that sent it when the tab has moved on', async () => {
    expect(await request('https://sender.example/')).toEqual({
      domain: 'sender.example',
      url: 'https://sender.example/',
      title: '',
      faviconURL: '',
      tabId: 7,
    });
  });

  it('is empty when the sender is unknown', async () => {
    expect((await request()).domain).toBe('');
  });
});

describe('wallet settings a page can read', () => {
  it('are only the ones its page scripts use', async () => {
    const settings = new SettingsState();
    await settings.setEnkryptSettings({
      installedTimestamp: 123,
      randomUserID: 'id',
      isMetricsEnabled: true,
    });
    await settings.setEVMSettings({
      inject: { disabled: true, timestamp: Date.now() },
    });
    await settings.setBtcSettings({ injectUnisat: true });
    await settings.setCurrencySettings({ value: 'EUR' });
    const { result } = await new BackgroundHandler().externalHandler({
      provider: ProviderName.enkrypt,
      message: JSON.stringify({ method: InternalMethods.getSettings }),
      sender: { context: 'window', tabId: 7 },
    });
    expect(JSON.parse(result!)).toEqual({
      evm: { inject: { disabled: true } },
      substrate: { injectPolkadotjs: false },
      btc: { injectUnisat: true },
    });
  });
});
