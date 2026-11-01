import { describe, it, expect } from 'vitest';
import { Provider } from '../inject';
import { handleIncomingMessage } from '../libs/message-router';
import { MessageMethod } from '@/providers/ethereum/types';
import { ProviderName, ProviderType } from '@/types/provider';

const ACCOUNT = { address: 'addr', pubkey: '0xpub' };

const providerAnswering = (answer: () => unknown) =>
  new Provider({
    name: ProviderName.solana,
    type: ProviderType.solana,
    sendMessageHandler: async () => answer(),
  });

describe('Solana provider isConnected', () => {
  it('starts disconnected', () => {
    expect(providerAnswering(() => []).isConnected()).toBe(false);
  });

  it('is connected after an approved connect', async () => {
    const provider = providerAnswering(() => [ACCOUNT]);
    await provider.connect();
    expect(provider.isConnected()).toBe(true);
  });

  it('stays disconnected after a declined connect', async () => {
    const provider = providerAnswering(() => {
      throw new Error('User rejected the request');
    });
    await expect(provider.connect()).rejects.toThrow('rejected');
    expect(provider.isConnected()).toBe(false);
  });

  it('stays disconnected when no account comes back', async () => {
    const provider = providerAnswering(() => []);
    await provider.connect();
    expect(provider.isConnected()).toBe(false);
  });

  it('is disconnected after disconnect', async () => {
    const provider = providerAnswering(() => [ACCOUNT]);
    await provider.connect();
    await provider.disconnect();
    expect(provider.isConnected()).toBe(false);
  });

  it('is connected after signing in', async () => {
    const provider = providerAnswering(() => ({ ...ACCOUNT }));
    await provider.signIn();
    expect(provider.isConnected()).toBe(true);
  });

  it('follows the accounts when the address changes', async () => {
    const provider = providerAnswering(() => []);
    await new Promise<void>(resolve => {
      provider.on('accountsChanged', () => resolve());
      handleIncomingMessage(
        provider as any,
        JSON.stringify({ method: MessageMethod.changeAddress, params: [] }),
      );
    });
    expect(provider.isConnected()).toBe(false);
  });
});
