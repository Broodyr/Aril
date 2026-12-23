import { InternalStorageNamespace } from '@/types/provider';
import { NetworkNameStorage } from '@/libs/network-names';
import { ActivityOptions } from './types';
import { Activity, ActivityStatus } from '@/types/activity';
const STORAGE_KEY = 'activity';
const MAX_PENDING_TIME = 12 * 60 * 60 * 1000; // 12 hours

/**
 * Whether a stored entry survives a save. A pending entry is dropped after 12
 * hours, except (fork) an EVM send this wallet signed: the activity screen
 * resolves it by its receipt or its nonce, and one still stuck after 12 hours
 * is the one that most needs Speed up or Cancel.
 */
export const isKept = (a: Activity, now: number): boolean =>
  a.status !== ActivityStatus.pending ||
  a.timestamp > now - MAX_PENDING_TIME ||
  (!!a.signedTx && !!a.nonce);

/**
 * Fork: of a Bitcoin transaction and its Speed ups and Cancels only one can go
 * through. Whether this one is still pending although another has.
 */
export const isOvertaken = (a: Activity, all: Activity[]): boolean => {
  if (a.status !== ActivityStatus.pending) return false;
  const family = [a.transactionHash, ...(a.replaces ?? [])];
  return all.some(
    b =>
      b.status === ActivityStatus.success &&
      b.transactionHash !== a.transactionHash &&
      [b.transactionHash, ...(b.replaces ?? [])].some(h => family.includes(h)),
  );
};

/** Hex addresses are the same in any case, others aren't. */
const isSameAddress = (a: string | undefined, b: string | undefined) =>
  !!a &&
  !!b &&
  (a === b ||
    (/^0x[0-9a-f]+$/i.test(a) && a.toLowerCase() === b.toLowerCase()));

const isSameNumber = (a: string | undefined, b: string | undefined) => {
  if (!a || !b) return false;
  try {
    return BigInt(a) === BigInt(b);
  } catch {
    return a === b;
  }
};

/**
 * Fork: whether `b` went through in place of `a`: an account's nonce is used
 * once. Every other account has the same numbers, so an incoming transaction
 * with this one says nothing.
 */
export const tookPlaceOf = (b: Activity, a: Activity): boolean =>
  a.status === ActivityStatus.pending &&
  (b.status === ActivityStatus.success || b.status === ActivityStatus.failed) &&
  a.transactionHash !== b.transactionHash &&
  isSameNumber(a.nonce, b.nonce) &&
  isSameAddress(a.from, b.from);

class ActivityState {
  #storage: NetworkNameStorage;
  constructor() {
    this.#storage = new NetworkNameStorage(
      InternalStorageNamespace.activityState,
    );
  }
  getActivityId(options: ActivityOptions) {
    return `${options.address.toLowerCase()}-${options.network}`;
  }
  getActivityCacheId(options: ActivityOptions) {
    return `${options.address.toLowerCase()}-${options.network}-cachetime`;
  }
  async addActivities(
    activity: Activity[],
    options: ActivityOptions,
  ): Promise<void> {
    await this.#updateActivities(options, stored =>
      this.#combine(stored, activity),
    );
  }

  #combine(activities: Activity[], activity: Activity[]): Activity[] {
    const liveHashesToRemove: string[] = [];
    activities.forEach(act => {
      activity.forEach(lact => {
        if (act.transactionHash === lact.transactionHash) {
          act.status = lact.status;
          // Fork: only a scan knows this; a just-sent record doesn't.
          act.isSelfTransfer ||= lact.isSelfTransfer;
          liveHashesToRemove.push(lact.transactionHash);
        }
        if (tookPlaceOf(lact, act)) {
          act.status = ActivityStatus.dropped;
          act.replaced = true;
        }
      });
    });
    activity = activity.filter(
      a => !liveHashesToRemove.includes(a.transactionHash),
    );
    let combined = activities.concat(activity);
    combined.sort((a, b) => {
      return b.timestamp - a.timestamp;
    });
    const currentTime = new Date().getTime();
    combined = combined.filter(a => isKept(a, currentTime));
    return combined.slice(0, 50);
  }

  async updateActivity(
    activity: Activity,
    options: ActivityOptions,
  ): Promise<void> {
    await this.#updateActivities(options, stored =>
      // the caller's copy can be older than what is stored
      stored.map(act =>
        act.transactionHash === activity.transactionHash
          ? { ...act, ...activity }
          : act,
      ),
    );
  }

  /** Fork: whether this transaction was sent before and is still waiting. */
  async isPending(hash: string, options: ActivityOptions): Promise<boolean> {
    return (await this.getAllActivities(options)).some(
      a => a.transactionHash === hash && a.status === ActivityStatus.pending,
    );
  }

  /** Fork: a send that was saved before it left, and then refused. Nothing is
   * changed if it turned out otherwise meanwhile. */
  async markRefused(hash: string, options: ActivityOptions): Promise<void> {
    await this.#updateActivities(options, stored =>
      stored.map(act =>
        act.transactionHash === hash && act.status === ActivityStatus.pending
          ? { ...act, status: ActivityStatus.failed }
          : act,
      ),
    );
  }

  async setCacheTime(options: ActivityOptions): Promise<void> {
    await this.#storage.set(this.getActivityCacheId(options), {
      [STORAGE_KEY]: new Date().getTime(),
    });
  }

  async getCacheTime(options: ActivityOptions): Promise<number> {
    const cacheTime: Record<string, number> = await this.#storage.get(
      this.getActivityCacheId(options),
    );
    if (!cacheTime || !cacheTime[STORAGE_KEY]) return 0;
    return cacheTime[STORAGE_KEY];
  }

  async getAllActivities(options: ActivityOptions): Promise<Activity[]> {
    return this.getActivitiesById(this.getActivityId(options));
  }

  async deleteAllActivities(options: ActivityOptions): Promise<void> {
    await this.#updateActivities(options, () => []);
  }

  async #updateActivities(
    options: ActivityOptions,
    change: (stored: Activity[]) => Activity[],
  ): Promise<void> {
    await this.#storage.update<Record<string, Activity[]>>(
      this.getActivityId(options),
      stored => ({ [STORAGE_KEY]: change(stored?.[STORAGE_KEY] ?? []) }),
    );
  }

  private async getActivitiesById(id: string): Promise<Activity[]> {
    const allStates: Record<string, Activity[]> = await this.#storage.get(id);
    if (!allStates || !allStates[STORAGE_KEY]) return [];
    return allStates[STORAGE_KEY];
  }
}
export default ActivityState;
