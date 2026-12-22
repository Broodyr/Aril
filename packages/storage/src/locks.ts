/** Runs `fn` while holding the named lock. An exclusive holder is alone; any
 * number of shared holders can hold the lock together. */
export type LockRunner = <T>(
  name: string,
  mode: "exclusive" | "shared",
  fn: () => Promise<T>,
) => Promise<T>;

interface Queue {
  /** settles when the last exclusive holder is done */
  exclusive: Promise<unknown>;
  /** settles when every shared holder since then is done */
  shared: Promise<unknown>;
}

/** Locks within one JavaScript context, for where there is no
 * `navigator.locks` (unit tests). */
export const createLocalLocks = (): LockRunner => {
  const queues = new Map<string, Queue>();
  return <T>(
    name: string,
    mode: "exclusive" | "shared",
    fn: () => Promise<T>,
  ): Promise<T> => {
    const { exclusive, shared } = queues.get(name) ?? {
      exclusive: Promise.resolve(),
      shared: Promise.resolve(),
    };
    const run =
      mode === "exclusive"
        ? Promise.all([exclusive, shared]).then(fn)
        : exclusive.then(fn);
    const settled = run.then(
      () => undefined,
      () => undefined,
    );
    queues.set(
      name,
      mode === "exclusive"
        ? { exclusive: settled, shared: Promise.resolve() }
        : { exclusive, shared: Promise.all([shared, settled]) },
    );
    return run;
  };
};

/** The browser's own locks: shared by the background and every page of the
 * extension, and let go when their holder closes. */
const webLocks: LockRunner = <T>(
  name: string,
  mode: "exclusive" | "shared",
  fn: () => Promise<T>,
) => navigator.locks.request(name, { mode }, fn) as Promise<T>;

const localLocks = createLocalLocks();

export const defaultLocks: LockRunner = (name, mode, fn) =>
  typeof navigator !== "undefined" && navigator.locks
    ? webLocks(name, mode, fn)
    : localLocks(name, mode, fn);
