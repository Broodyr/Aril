import type { Updater } from '@enkryptcom/storage';
import BrowserStorage from '../common/browser-storage';
import { convertNetworkNames } from './convert';

let isBuiltIn: ((chainID: string) => boolean) | undefined;
/** libs/utils/networks says so when it loads: importing the networks here would
 * be a circle, since they use these stores. */
export const knowBuiltInNetworks = (check: (chainID: string) => boolean) => {
  isBuiltIn = check;
};

let ready: Promise<void> | undefined;

/** Once what is stored uses the names of now. Fails when that doesn't work;
 * the next use tries again. */
export const networkNamesReady = (): Promise<void> => {
  ready ??= convertNetworkNames(isBuiltIn).catch(e => {
    ready = undefined;
    throw e;
  });
  return ready;
};

/**
 * For every store that keeps networks by name: nothing is read or written
 * before the conversion. If that fails, the store still works: what isn't
 * converted yet stays stored but isn't found, and is added to what is there
 * once a later try succeeds.
 */
export class NetworkNameStorage extends BrowserStorage {
  async #settled(): Promise<void> {
    await networkNamesReady().catch(e =>
      console.error('Could not convert the names of added networks', e),
    );
  }
  async get(key: string) {
    await this.#settled();
    return super.get(key);
  }
  async set(key: string, value: any) {
    await this.#settled();
    return super.set(key, value);
  }
  async update<T = any>(key: string, fn: Updater<T>) {
    await this.#settled();
    return super.update<T>(key, fn);
  }
  async remove(key: string) {
    await this.#settled();
    return super.remove(key);
  }
}
