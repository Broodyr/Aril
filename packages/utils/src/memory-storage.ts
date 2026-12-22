import { BrowserStorageArea } from "@enkryptcom/types";

/** Keeps copies, as IndexedDB does: changing an object after storing or
 * reading it doesn't change what is stored. */
class MemoryStorage implements BrowserStorageArea {
  private storage: { [key: string]: any } = {};

  async get(key: string): Promise<Record<string, any>> {
    return this.storage[key]
      ? { [key]: structuredClone(this.storage[key]) }
      : {};
  }

  async set(items: Record<string, any>): Promise<void> {
    Object.keys(items).forEach((key) => {
      this.storage[key] = structuredClone(items[key]);
    });
  }

  async remove(key: string): Promise<void> {
    delete this.storage[key];
  }

  async clear(): Promise<void> {
    this.storage = {};
  }

  async keys(): Promise<string[]> {
    return Object.keys(this.storage);
  }

  async getWholeStorage(): Promise<Record<string, any>> {
    return this.storage;
  }
}

export default MemoryStorage;
