import { BrowserStorageArea } from "@enkryptcom/types";
import { LockRunner } from "./locks";

export interface StorageOptions {
  storage?: BrowserStorageArea;
  locks?: LockRunner;
}

/** Turns what is stored (null if nothing is) into what should be. `undefined`
 * leaves it as it is, `null` removes it. */
export type Updater<T> = (
  current: T | null,
) => T | null | undefined | Promise<T | null | undefined>;
