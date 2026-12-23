import { computed, ref } from 'vue';
import ActivityState from '@/libs/activity-state';
import { Activity } from '@/types/activity';
import {
  Delivery,
  Outcome,
  SignedSend,
  UNKNOWN_TEXT,
} from '@/providers/common/libs/send/broadcast';

/**
 * Fork: sends what a site's popup, Speed up or Cancel has signed, by the same
 * rules as the wallet's own sends. While the outcome is unknown, `again` hands
 * over the very same bytes; nothing new is signed.
 */
export const useDelivery = () => {
  const isUnknown = ref(false);
  const isBusy = ref(false);
  const reason = ref('');
  let delivery: Delivery | undefined;

  const deliver = async () => {
    isBusy.value = true;
    try {
      await delivery!.deliver();
    } finally {
      isBusy.value = false;
    }
  };

  return {
    isUnknown,
    isBusy,
    unknownText: computed(() =>
      isUnknown.value ? `${UNKNOWN_TEXT} (${reason.value})` : '',
    ),
    /** Throws only if nothing left the computer. `onOutcome` can be called
     * more than once: an answer can still come later. */
    start: (
      send: SignedSend,
      activity: Omit<Activity, 'transactionHash' | 'status'>,
      owner: { address: string; network: Activity['network'] },
      onOutcome: (outcome: Outcome) => unknown,
    ): Promise<void> => {
      delivery = new Delivery(
        send,
        activity,
        owner,
        new ActivityState(),
        outcome => {
          isUnknown.value = outcome.kind === 'unknown';
          reason.value = outcome.kind === 'accepted' ? '' : outcome.reason;
          onOutcome(outcome);
        },
      );
      return deliver();
    },
    again: deliver,
  };
};
