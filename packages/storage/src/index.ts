import { BrowserStorageArea } from "@enkryptcom/types";
import { StorageOptions, Updater } from "./types";
import { LocalForage } from "./local-forage";
import { defaultLocks, LockRunner } from "./locks";
import { isSame } from "./same";

/**
 * Fork: a namespace keeps one entry per key. Upstream kept one object with all
 * of a namespace's keys and rewrote it on every `set`, so two writes at once
 * lost one of them.
 *
 * Entries (`<namespace>/<key>`) live next to where that object was (the entry
 * `<namespace>`). It is moved the first time a namespace is used:
 *
 * 1. copy each key to its own entry, and read every copy back;
 * 2. write the layout entry (`<namespace>:layout`): from here the copies count;
 * 3. remove the old object.
 *
 * Without a layout entry the old object is what counts, so a move that was
 * interrupted or failed starts over from it. While it can't be moved, it is
 * still read but nothing is written. An old object that turns up after the
 * move was written by an older version of the add-on: it is left alone.
 *
 * Two locks keep contexts (the background, every page) apart. Moving and
 * clearing hold the namespace's lock alone; a write shares that one and holds
 * its key's lock alone.
 */
interface Layout {
  version: 2;
  /** the old object was copied, and may still have to be removed */
  removeOld: boolean;
}

export class Storage {
  namespace: string;

  private storage: BrowserStorageArea;

  private locks: LockRunner;

  /** nothing else is kept in `storage` */
  private ownsStorage: boolean;

  private moved: Promise<void> | undefined;

  constructor(namespace: string, options: StorageOptions = {}) {
    this.namespace = namespace;
    this.ownsStorage = !options.storage;
    this.storage = options.storage ?? new LocalForage(namespace);
    this.locks = options.locks ?? defaultLocks;
  }

  async get(key: string): Promise<any> {
    try {
      await this.ready();
    } catch (e) {
      const old = await this.read(this.namespace);
      if (!old) throw e;
      console.error(`Reading ${this.namespace} from its old layout`, e);
      return old[key] || null;
    }
    return this.read(this.entry(key));
  }

  /** Everything that has something stored. */
  async keys(): Promise<string[]> {
    await this.ready();
    return (await this.entries()).map((entry) =>
      entry.slice(this.entry("").length),
    );
  }

  async set(key: string, val: any): Promise<void> {
    await this.write(key, () => this.storage.set({ [this.entry(key)]: val }));
  }

  /**
   * Reads, changes and writes one key while nothing else can write it, here or
   * in another context. `fn` must not use this storage itself: it could wait
   * for its own lock. Returns what is stored afterwards.
   */
  async update<T = any>(key: string, fn: Updater<T>): Promise<T | null> {
    return this.write(key, async () => {
      const entry = this.entry(key);
      const current = (await this.read(entry)) as T | null;
      const next = await fn(current);
      if (next === undefined) return this.read(entry);
      if (next === null) await this.storage.remove(entry);
      else await this.storage.set({ [entry]: next });
      return next;
    });
  }

  async remove(key: string): Promise<void> {
    await this.write(key, () => this.storage.remove(this.entry(key)));
  }

  /** Removes everything in the namespace, whatever layout it is in. */
  async clear(): Promise<void> {
    await this.locks(this.lockName(), "exclusive", async () => {
      if (this.ownsStorage) await this.storage.clear();
      else {
        await this.storage.remove(this.namespace);
        for (const entry of await this.entries())
          await this.storage.remove(entry);
      }
      await this.writeLayout({ version: 2, removeOld: false });
    });
  }

  private entry(key: string) {
    return `${this.namespace}/${key}`;
  }

  private layoutEntry() {
    return `${this.namespace}:layout`;
  }

  private lockName(key?: string) {
    const name = `enkrypt-storage:${this.namespace}`;
    return key === undefined ? name : `${name}/${key}`;
  }

  private async read(entry: string): Promise<any> {
    return (await this.storage.get(entry))[entry] || null;
  }

  private async entries(): Promise<string[]> {
    return (await this.storage.keys()).filter((k) =>
      k.startsWith(this.entry("")),
    );
  }

  private writeLayout(layout: Layout) {
    return this.storage.set({ [this.layoutEntry()]: layout });
  }

  private async write<T>(key: string, fn: () => Promise<T>): Promise<T> {
    await this.ready();
    return this.locks(this.lockName(), "shared", () =>
      this.locks(this.lockName(key), "exclusive", fn),
    );
  }

  /** Once the namespace has one entry per key. A failure is tried again on the
   * next use. */
  private ready(): Promise<void> {
    this.moved ??= this.moveOldLayout().catch((e) => {
      this.moved = undefined;
      throw e;
    });
    return this.moved;
  }

  private async moveOldLayout(): Promise<void> {
    const readLayout = (): Promise<Layout | null> =>
      this.read(this.layoutEntry());
    const seen = await readLayout();
    if (seen && !seen.removeOld) return;
    await this.locks(this.lockName(), "exclusive", async () => {
      // another context may have finished it meanwhile
      let layout = await readLayout();
      if (!layout) {
        const old: Record<string, any> | null = await this.read(this.namespace);
        if (old) await this.copyOld(old);
        layout = { version: 2, removeOld: !!old };
        await this.writeLayout(layout);
      }
      if (!layout.removeOld) return;
      try {
        await this.storage.remove(this.namespace);
        await this.writeLayout({ version: 2, removeOld: false });
      } catch (e) {
        // the copies count already: leave this for the next time
        console.error(`Could not remove the old ${this.namespace}`, e);
      }
    });
  }

  private async copyOld(old: Record<string, any>): Promise<void> {
    // null, 0 and "" have always read as nothing stored
    const keys = Object.keys(old).filter((key) => old[key]);
    // left by an interrupted move, and no longer in the old object
    const current = new Set(keys.map((key) => this.entry(key)));
    for (const entry of await this.entries())
      if (!current.has(entry)) await this.storage.remove(entry);
    await this.storage.set(
      Object.fromEntries(keys.map((key) => [this.entry(key), old[key]])),
    );
    const copies = await Promise.all(
      keys.map((key) => this.read(this.entry(key))),
    );
    if (!keys.every((key, i) => isSame(copies[i], old[key])))
      throw new Error(`storage: ${this.namespace} was not copied correctly`);
  }
}

export type { StorageOptions, Updater } from "./types";
export { createLocalLocks } from "./locks";
export type { LockRunner } from "./locks";
