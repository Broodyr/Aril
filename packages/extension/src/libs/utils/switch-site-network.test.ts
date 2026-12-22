import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BaseNetwork } from '@/types/base-network';
import { ProviderName } from '@/types/provider';
import { switchSiteNetwork } from './switch-site-network';

const { state } = vi.hoisted(() => ({
  state: { selected: null as string | null, sent: [] as any[] },
}));
vi.mock('@/libs/domain-state', () => ({
  default: class {
    getCurrentTabInfo = async () => ({ origin: '.site', tabId: 7 });
    getSelectedNetWork = async () => state.selected;
    setSelectedNetwork = async (name: string) => (state.selected = name);
  },
}));
vi.mock('@/libs/messenger/internal-messenger', () => ({
  default: async ({ method, params }: any, site: any) => {
    expect(site).toMatchObject({ origin: '.site', tabId: 7 });
    state.sent.push([method, ...params]);
  },
}));

const pick = (provider: ProviderName, name: string, chainID?: string) =>
  switchSiteNetwork({ provider, name, chainID } as unknown as BaseNetwork);
const told = (method: string) =>
  state.sent
    .filter(([, message]) => message?.method === method)
    .map(([, message]) => message.params);

beforeEach(() => {
  state.selected = null;
  state.sent.length = 0;
});

describe('picking a network with a site open', () => {
  it.each([
    ['0xAB5', '0xab5'], // Derive, as the wallet's list has it
    ['0x0abc', '0xabc'],
    ['0x1', '0x1'],
  ])('tells the site chain %s as %s', async (saved, expected) => {
    await pick(ProviderName.ethereum, 'net', saved);
    expect(told('changeChainId')).toEqual([[expected]]);
    expect(told('enkrypt_chainChanged')).toEqual([['net']]);
    expect(state.selected).toBe('net');
  });

  it('does not repeat a chain the site is on', async () => {
    state.selected = 'net';
    await pick(ProviderName.ethereum, 'net', '0x1');
    expect(told('changeChainId')).toEqual([]);
  });

  it('switches Bitcoin’s networks without a chain ID', async () => {
    await pick(ProviderName.bitcoin, 'Litecoin');
    expect(state.sent[0].at(-1)).toBe('Litecoin');
    expect(told('changeChainId')).toEqual([]);
    expect(state.selected).toBe('Litecoin');
  });
});
