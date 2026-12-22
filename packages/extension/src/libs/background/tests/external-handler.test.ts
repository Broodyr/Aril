// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ProviderName, ProviderRequestOptions } from '@/types/provider';
import { PageMethods } from '@/types/messenger';
import { toOrigin } from '@/libs/utils/site';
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
vi.mock('@/libs/keyring/keyring', () => ({ default: class {} }));
vi.mock(
  '@/libs/common/browser-storage',
  () => import('@/libs/common/tests/memory-browser-storage'),
);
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

const pageAt = (url: string) => ({
  tabId: 7,
  url,
  origin: toOrigin(url),
  signal: new AbortController().signal,
  notify: () => {},
});
const request = async (url: string) => {
  await new BackgroundHandler().externalHandler(
    {
      provider: ProviderName.ethereum,
      message: JSON.stringify({ method: 'eth_accounts', params: [] }),
    },
    pageAt(url),
  );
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
      origin: 'https://dapp.example',
      site: 'dapp.example',
      url: 'https://dapp.example/page',
      title: 'dApp',
      faviconURL: 'https://dapp.example/icon.png',
      tabId: 7,
    });
  });

  it('stays the page that sent it when the tab has moved on', async () => {
    expect(await request('https://sender.example/')).toEqual({
      origin: 'https://sender.example',
      site: 'sender.example',
      url: 'https://sender.example/',
      title: '',
      faviconURL: '',
      tabId: 7,
    });
  });

  it('names another port or scheme on the same host as another site', async () => {
    expect(await request('http://dapp.example/page')).toMatchObject({
      origin: 'http://dapp.example',
      site: 'http://dapp.example',
      title: '',
      faviconURL: '',
    });
    requests.length = 0;
    expect(await request('https://dapp.example:8443/')).toMatchObject({
      origin: 'https://dapp.example:8443',
      site: 'dapp.example:8443',
      title: '',
    });
  });

  it('is empty for a page without one', async () => {
    expect((await request('file:///C:/page.html')).origin).toBe('');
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
    const { result } = await new BackgroundHandler().externalHandler(
      {
        provider: ProviderName.enkrypt,
        message: JSON.stringify({ method: PageMethods.getSettings }),
      },
      pageAt('https://dapp.example/'),
    );
    expect(JSON.parse(result!)).toEqual({
      evm: { inject: { disabled: true } },
      substrate: { injectPolkadotjs: false },
      btc: { injectUnisat: true },
    });
  });
});
