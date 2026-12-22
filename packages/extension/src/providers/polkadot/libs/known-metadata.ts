import BrowserStorage from '@/libs/common/browser-storage';
import { PolkadotStorageNamespace } from '../types';

const STORE = 'store';

/**
 * Fork: the chain version a site last sent metadata for, so sites stop
 * offering it again. The metadata itself is never kept or used: requests are
 * read with what the chain's own node says now.
 */
export default class KnownMetadata {
  #storage = new BrowserStorage(PolkadotStorageNamespace.metadata);

  async getAll(): Promise<{ genesisHash: string; specVersion: number }[]> {
    const stored: Record<string, { specVersion: number }> =
      (await this.#storage.get(STORE)) ?? {};
    return Object.entries(stored).map(([genesisHash, { specVersion }]) => ({
      genesisHash,
      specVersion,
    }));
  }

  async add(genesisHash: string, specVersion: number): Promise<void> {
    await this.#storage.update<Record<string, { specVersion: number }>>(
      STORE,
      stored => ({ ...stored, [genesisHash]: { specVersion } }),
    );
  }
}
