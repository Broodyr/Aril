// @vitest-environment node
import { describe, it, expect, vi, afterEach } from 'vitest';
import { MemoryStorage } from '@enkryptcom/utils';
import { SignerType } from '@enkryptcom/types';
import KeyRingBase from '../keyring';

vi.mock('@/libs/common/browser-storage', async () => {
  const { Storage } = await import('@enkryptcom/storage');
  return {
    default: class extends Storage {
      constructor(namespace: string) {
        super(namespace, { storage: new MemoryStorage() });
      }
    },
  };
});

const HOUR = 60 * 60 * 1000;

afterEach(() => {
  vi.useRealTimers();
});

describe('Automatic lock', () => {
  it('comes 8 hours after the last unlock or use', async () => {
    const keyring = new KeyRingBase();
    await keyring.init({
      mnemonic:
        'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',
      password: 'password',
    });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await keyring.unlock('password');
    vi.advanceTimersByTime(8 * HOUR - 1);
    expect(keyring.isLocked()).toBe(false);
    await keyring.getNewAccount({
      basePath: "m/44'/60'/0'/0",
      signerType: SignerType.secp256k1,
    });
    vi.advanceTimersByTime(8 * HOUR - 1);
    expect(keyring.isLocked()).toBe(false);
    vi.advanceTimersByTime(1);
    expect(keyring.isLocked()).toBe(true);
  }, 20_000);
});
