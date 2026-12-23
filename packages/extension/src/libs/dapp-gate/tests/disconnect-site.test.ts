// @vitest-environment node
import {
  openPage,
  Page,
  picked,
  reset,
  settle,
  state,
  wallet,
} from './harness';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NetworkNames } from '@enkryptcom/types';
import { BASE, runtimeOf } from '@/libs/messenger/tests/fake-browser';
import { disconnectSite } from '@/libs/utils/disconnect-site';
import { siteApprovals } from '@/libs/utils/site-approvals';
import { EnkryptWallet } from '@/providers/solana/libs/wallet-standard/wallet';

// The user disconnects a site in the wallet: it loses its access, and each of
// its pages hears of it, as each chain's standard has it.

const { channel } = vi.hoisted(() => ({ channel: { isDown: false } }));
vi.mock('@/libs/messenger/internal-messenger', () => ({
  default: async (request: any) => {
    if (channel.isDown) throw new Error('no background');
    return runtimeOf({
      url: `${BASE}action.html`,
      frameId: 0,
    }).sendMessage({ message: JSON.stringify(request) });
  },
}));

// loading the background takes a while on a busy computer
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const SITE = 'https://dapp.example';
const page = (path = '/', site = SITE) => openPage(site + path);
const pause = (ms = 60) => new Promise(resolve => setTimeout(resolve, ms));
/** until each of these pages was told something, and then a little longer */
const areTold = async (...pages: Page[]) => {
  await vi.waitFor(
    () => pages.forEach(({ told }) => expect(told).not.toHaveLength(0)),
    5000,
  );
  await pause();
};
/** what the page's events say, in order */
const hear = (from: Page) => {
  const heard: string[] = [];
  const on = (name: string, provider: any) => {
    for (const event of ['accountsChanged', 'disconnect', 'connect'])
      provider.on(event, (...args: unknown[]) =>
        heard.push(`${name} ${event} ${JSON.stringify(args)}`),
      );
  };
  on('eth', from.ethereum);
  on('btc', from.bitcoin);
  on('sol', from.solana);
  return heard;
};
const isConnected = async (site = SITE) =>
  Object.fromEntries(
    await Promise.all(
      Object.entries(siteApprovals).map(async ([name, Approvals]) => [
        name,
        await new Approvals().isConnected(site),
      ]),
    ),
  );

beforeEach(async () => {
  channel.isDown = false;
  await reset();
});
afterEach(() => vi.restoreAllMocks());

describe('Disconnecting a site', () => {
  it('tells all its pages, in every tab, and no other site', async () => {
    const [first, second, other] = [
      await page(),
      await page('/other'),
      await page('/', 'https://other.example'),
    ];
    for (const p of [first, second, other]) {
      await p.ethereum.request({ method: 'eth_requestAccounts' });
      await p.bitcoin.requestAccounts();
    }
    const [atFirst, atSecond, atOther] = [first, second, other].map(hear);
    await disconnectSite(SITE);
    await areTold(first, second);
    const told = ['eth accountsChanged [[]]', 'btc accountsChanged [[]]'];
    expect(atFirst.sort()).toEqual([...told].sort());
    expect(atSecond.sort()).toEqual([...told].sort());
    expect(atOther).toEqual([]);
    expect(other.told).toEqual([]);
    expect(first.ethereum.selectedAddress).toBeNull();
    // and its access is gone
    expect(
      await settle(first.ethereum.request({ method: 'eth_accounts' })),
    ).toEqual([]);
    expect((await isConnected('https://other.example')).ethereum).toBe(true);
  });

  it('only on the chains it was connected on', async () => {
    const it = await page();
    await it.ethereum.request({ method: 'eth_requestAccounts' });
    // these are in use, but not connected
    await it.bitcoin.getNetwork();
    await settle(it.solana.request({ method: 'sol_signTransaction' }));
    const heard = hear(it);
    await disconnectSite(SITE);
    await areTold(it);
    expect(heard).toEqual(['eth accountsChanged [[]]']);
    expect(it.told.map(({ provider }) => provider)).toEqual(['ethereum']);
  });

  it('tells a page that never asked for the account itself', async () => {
    const first = await page();
    await first.ethereum.request({ method: 'eth_requestAccounts' });
    const second = await page('/later');
    await second.ethereum.request({ method: 'eth_accounts' });
    const heard = hear(second);
    await disconnectSite(SITE);
    await areTold(second);
    expect(heard).toEqual(['eth accountsChanged [[]]']);
  });

  it('a Solana site hears a change to no accounts, and no popup opens', async () => {
    const it = await page();
    const standard = new EnkryptWallet(it.solana as any);
    await standard.features['standard:connect'].connect();
    expect(standard.accounts).toHaveLength(1);
    const changes: unknown[] = [];
    standard.features['standard:events'].on('change', change =>
      changes.push(change),
    );
    const popups = state.popups.length;
    await disconnectSite(SITE);
    await areTold(it);
    expect(changes).toEqual([{ accounts: [] }]);
    expect(standard.accounts).toEqual([]);
    expect(it.solana.connected).toBe(false);
    expect(state.popups).toHaveLength(popups);
    // it can connect again, which asks the user
    await standard.features['standard:connect'].connect();
    expect(state.popups).toHaveLength(popups + 1);
    expect(standard.accounts).toHaveLength(1);
  });

  it('a Solana site that disconnects itself hears the same', async () => {
    const it = await page();
    const standard = new EnkryptWallet(it.solana as any);
    await standard.features['standard:connect'].connect();
    const changes: unknown[] = [];
    standard.features['standard:events'].on('change', change =>
      changes.push(change),
    );
    // some disconnect again when they hear of it
    it.solana.on('accountsChanged', () => {
      if (!it.solana.accounts.length) it.solana.disconnect();
    });
    await standard.features['standard:disconnect'].disconnect();
    expect(changes).toEqual([{ accounts: [] }]);
    expect(standard.accounts).toEqual([]);
    // the user's approval stays, so connecting again doesn't ask
    const popups = state.popups.length;
    await standard.features['standard:connect'].connect();
    expect(state.popups).toHaveLength(popups);
    expect(standard.accounts).toHaveLength(1);
    expect(changes).toHaveLength(2);
  });

  it('a Polkadot site’s subscribers get an empty list', async () => {
    const it = await page();
    const injected = await it.polkadot.enable('dapp');
    const lists: string[][] = [];
    const ended: unknown[] = [];
    injected.accounts.subscribe(
      list => void lists.push(list.map(({ address }) => address)),
    );
    const unsubscribe = injected.accounts.subscribe(
      list => void ended.push(list),
    );
    await vi.waitFor(() => expect(ended).toHaveLength(1));
    unsubscribe();
    await disconnectSite(SITE);
    await areTold(it);
    expect(lists).toEqual([[wallet.dot.address, wallet.dot2.address], []]);
    expect(ended).toHaveLength(1);
  });

  it('works while the site can’t be told', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const it = await page();
    await it.ethereum.request({ method: 'eth_requestAccounts' });
    await it.bitcoin.requestAccounts();
    await it.solana.connect();
    channel.isDown = true;
    await disconnectSite(SITE);
    expect(await isConnected()).toEqual({
      ethereum: false,
      bitcoin: false,
      solana: false,
      polkadot: false,
    });
    expect(
      await settle(it.ethereum.request({ method: 'eth_accounts' })),
    ).toEqual([]);
  });

  it('one chain that fails doesn’t keep the others’ access', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const it = await page();
    await it.ethereum.request({ method: 'eth_requestAccounts' });
    await it.bitcoin.requestAccounts();
    vi.spyOn(
      siteApprovals.ethereum!.prototype,
      'deleteState',
    ).mockRejectedValue(new Error('disk full'));
    await expect(disconnectSite(SITE)).rejects.toThrow('disk full');
    await areTold(it);
    expect(await isConnected()).toMatchObject({
      ethereum: true,
      bitcoin: false,
    });
    expect(it.told.map(({ provider }) => provider)).toEqual(['bitcoin']);
  });

  it('says nothing when the site is connected again already', async () => {
    const it = await page();
    await it.ethereum.request({ method: 'eth_requestAccounts' });
    const heard = hear(it);
    const { sendMessage } = runtimeOf({
      url: `${BASE}action.html`,
      frameId: 0,
    });
    await sendMessage({
      message: JSON.stringify({
        method: 'enkrypt_siteDisconnected',
        params: [SITE, ['ethereum']],
      }),
    });
    await pause();
    expect(heard).toEqual([]);
  });

  it('a site that wasn’t connected hears nothing', async () => {
    const it = await page();
    await settle(it.ethereum.request({ method: 'eth_accounts' }));
    await disconnectSite(SITE);
    await pause();
    expect(it.told).toEqual([]);
  });
});

it('Bitcoin counts as connected on any of its networks', async () => {
  const it = await page();
  await it.bitcoin.requestAccounts();
  // approved for the testnet only, while the page is on mainnet
  const { bitcoin: Approvals } = siteApprovals as any;
  await new Approvals().deleteState(SITE);
  await new Approvals().addApprovedAddress(
    picked[NetworkNames.BitcoinTest].address,
    SITE,
    NetworkNames.BitcoinTest,
  );
  await disconnectSite(SITE);
  await areTold(it);
  expect(it.told).toEqual([
    { provider: 'bitcoin', message: { method: 'changeAddress', params: [] } },
  ]);
});
