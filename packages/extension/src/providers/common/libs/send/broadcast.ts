import { errorText } from '@/libs/error';
import { Activity, ActivityStatus } from '@/types/activity';
import { BROADCAST_PATIENCE } from './waits';

/**
 * Fork: what became of a signed transaction that was handed to the network.
 * Only a node that clearly refuses it makes it a failure. No answer, or one
 * that doesn't say, is "unknown": it may be on its way, and another payment
 * could then be a second one.
 */
export type Outcome =
  | { kind: 'accepted' }
  /** `error`: the node's own, for a site that asks */
  | { kind: 'refused'; reason: string; error?: unknown }
  | { kind: 'unknown'; reason: string };

export const accepted: Outcome = { kind: 'accepted' };
export const refused = (reason: string, error?: unknown): Outcome => ({
  kind: 'refused',
  reason,
  ...(error !== undefined && { error }),
});
export const unknown = (reason: string): Outcome => ({
  kind: 'unknown',
  reason,
});

export const UNKNOWN_TEXT =
  "It isn't known whether this went out, and it may still go through: don't pay a second time. Sending the same transaction again is safe, because it can only go through once.";

export interface SignedSend {
  hash: string;
  /**
   * Hands these bytes to the network, the same ones each time.
   * `mayBeOut`: an earlier try may have got through, so "already used" can
   * mean this very transaction.
   */
  broadcast: (mayBeOut: boolean) => Promise<Outcome>;
  /** forgets what is no longer true of the account */
  after?: (outcome: Outcome) => unknown;
}

export interface ActivityStore {
  addActivities: (
    activities: Activity[],
    owner: { address: string; network: Activity['network'] },
  ) => Promise<void>;
  /** whether this very transaction was sent before, and is still pending */
  isPending: (
    hash: string,
    owner: { address: string; network: Activity['network'] },
  ) => Promise<boolean>;
  /** marks one failed, unless more is known about it by now */
  markRefused: (
    hash: string,
    owner: { address: string; network: Activity['network'] },
  ) => Promise<void>;
}

/**
 * Sends a signed transaction, and the same one again if asked. It is saved as
 * pending before anything leaves the computer.
 */
export class Delivery {
  #isSaved = false;
  #mayBeOut = false;
  #run = 0;

  constructor(
    private send: SignedSend,
    private activity: Omit<Activity, 'transactionHash' | 'status'>,
    private owner: { address: string; network: Activity['network'] },
    private store: ActivityStore,
    /** also called later, if an answer comes after the wait for it ended */
    private onOutcome: (outcome: Outcome) => void,
  ) {}

  async deliver(): Promise<void> {
    const run = ++this.#run;
    if (!this.#isSaved) {
      // the same payment signed again can be the same transaction
      this.#mayBeOut = await this.store.isPending(this.send.hash, this.owner);
      await this.store.addActivities(
        [
          {
            ...this.activity,
            transactionHash: this.send.hash,
            status: ActivityStatus.pending,
          },
        ],
        this.owner,
      );
      this.#isSaved = true;
    }
    const settle = async (outcome: Outcome) => {
      if (run !== this.#run) return;
      if (outcome.kind === 'refused')
        await this.store
          .markRefused(this.send.hash, this.owner)
          .catch(console.error);
      else this.#mayBeOut = true;
      try {
        await this.send.after?.(outcome);
      } catch (e) {
        console.error(e);
      }
      if (run === this.#run) this.onOutcome(outcome);
    };
    const answer = this.send
      .broadcast(this.#mayBeOut)
      .catch(e => unknown(errorText(e)));
    let timer: ReturnType<typeof setTimeout>;
    const late = new Promise<undefined>(resolve => {
      timer = setTimeout(() => resolve(undefined), BROADCAST_PATIENCE);
    });
    const outcome = await Promise.race([answer, late]);
    clearTimeout(timer!);
    if (outcome) return settle(outcome);
    await settle(unknown("The network didn't answer."));
    answer.then(settle);
  }
}
