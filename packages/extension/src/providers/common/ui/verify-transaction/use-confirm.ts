import {
  computed,
  onBeforeMount,
  onUnmounted,
  ref,
  shallowRef,
  ShallowRef,
} from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { EnkryptAccount } from '@enkryptcom/types';
import PublicKeyRing from '@/libs/keyring/public-keyring';
import ActivityState from '@/libs/activity-state';
import { portfolioCache } from '@/libs/portfolio';
import { getNetworkByName } from '@/libs/utils/networks';
import { errorText, useDescription } from '@/libs/signing/use-description';
import { Activity, ActivityType } from '@/types/activity';
import type { BaseNetwork } from '@/types/base-network';
import type { ToTokenData } from '@action/types/token';
import type { GasFeeInfo } from '@/providers/common/types';
import { trackSendEvents } from '@/libs/metrics';
import { SendEventType } from '@/libs/metrics/types';
import {
  Delivery,
  Outcome,
  SignedSend,
} from '@/providers/common/libs/send/broadcast';
import { DONE_STAY } from '@/providers/common/libs/send/waits';
import type { ConfirmParams } from '../send-transaction/use-send';

/** What a confirm screen shows, read from the transaction it signs. */
export interface ShownSend {
  toAddress: string;
  token: ToTokenData;
  fee: GasFeeInfo;
}

const UNKNOWN =
  "It isn't known whether this went out, and it may still go through: don't pay a second time. Sending the same transaction again is safe, because it can only go through once.";

/**
 * Fork: the confirm screen of all chains. It shows only what `load` read from
 * the transaction, signs that same one, and says what became of it: sent,
 * refused, or unknown. Then the signed transaction can be sent again as it is,
 * and nothing new is signed.
 */
export const useConfirm = <
  Params extends ConfirmParams,
  Network extends BaseNetwork,
  Shown extends ShownSend,
>(options: {
  network: BaseNetwork;
  load: (params: Params, network: Network) => Promise<Shown> | Shown;
  /** undefined: something else is on screen now, and has to be confirmed */
  sign: (
    shown: Shown,
    context: {
      params: Params;
      network: Network;
      account: EnkryptAccount;
      show: (next: Shown, notice: string) => void;
    },
  ) => Promise<
    | { send: SignedSend; activity?: Partial<Activity>; from?: string }
    | undefined
  >;
}) => {
  const route = useRoute();
  const router = useRouter();
  const params: Params = JSON.parse(
    Buffer.from(route.query.txData as string, 'base64').toString('utf8'),
  );
  const network = shallowRef(options.network as Network) as ShallowRef<Network>;
  const account = ref<EnkryptAccount>();
  const phase = ref<'ready' | 'sending' | 'sent' | 'unknown'>('ready');
  const isDialogOpen = ref(false);
  const message = ref('');
  let delivery: Delivery | undefined;
  let isGone = false;
  onUnmounted(() => (isGone = true));

  const {
    description: shown,
    loadError,
    reload,
    show,
  } = useDescription<Shown>(async () => {
    network.value = (await getNetworkByName(
      route.query.id as string,
    )) as unknown as Network;
    account.value = await new PublicKeyRing().getAccount(params.fromAddress);
    return options.load(params, network.value);
  });
  onBeforeMount(() => {
    reload().then(() =>
      trackSendEvents(SendEventType.SendVerify, {
        network: network.value.name,
      }),
    );
  });

  const track = (event: SendEventType, error?: string) =>
    trackSendEvents(event, { network: network.value.name, error });

  const onOutcome = (outcome: Outcome) => {
    if (outcome.kind === 'accepted') {
      track(SendEventType.SendComplete);
      message.value = '';
      phase.value = 'sent';
      isDialogOpen.value = !isGone;
      setTimeout(() => {
        if (!isGone) router.go(-2);
      }, DONE_STAY);
      return;
    }
    track(SendEventType.SendFailed, outcome.reason);
    isDialogOpen.value = false;
    phase.value = outcome.kind === 'refused' ? 'ready' : 'unknown';
    message.value =
      outcome.kind === 'refused'
        ? `Not sent. ${outcome.reason}`
        : `${UNKNOWN} (${outcome.reason})`;
  };

  const send = async () => {
    if (loadError.value) return reload();
    if (!shown.value || !['ready', 'unknown'].includes(phase.value)) return;
    const before = phase.value;
    phase.value = 'sending';
    isDialogOpen.value = true;
    message.value = '';
    try {
      if (before === 'ready') {
        delivery = undefined;
        track(SendEventType.SendApprove);
        const current = shown.value;
        const signed = await options.sign(current, {
          params,
          network: network.value,
          account: account.value!,
          show: (next, notice) => {
            show(next);
            message.value = notice;
          },
        });
        if (!signed) {
          isDialogOpen.value = false;
          // the second half of a double click must not land on the new one
          await new Promise(resolve => setTimeout(resolve, 1000));
          phase.value = 'ready';
          return;
        }
        const from = network.value.displayAddress(params.fromAddress);
        const { token, toAddress } = current;
        const { after } = signed.send;
        signed.send.after = outcome => {
          portfolioCache.forget(network.value.name, params.fromAddress);
          return after?.(outcome);
        };
        delivery = new Delivery(
          signed.send,
          {
            from,
            to: toAddress,
            isIncoming: from === toAddress,
            network: network.value.name,
            timestamp: new Date().getTime(),
            token: {
              decimals: token.decimals,
              icon: token.icon,
              name: token.name,
              symbol: token.symbol,
              price: token.price,
            },
            type: ActivityType.transaction,
            value: token.amount,
            ...signed.activity,
          },
          { address: from, network: network.value.name },
          new ActivityState(),
          onOutcome,
        );
      }
      await delivery!.deliver();
    } catch (e) {
      // nothing left the computer
      console.error(e);
      isDialogOpen.value = false;
      phase.value = before;
      message.value = `Not sent. ${errorText(e)}`;
      track(SendEventType.SendFailed, errorText(e));
    }
  };

  return {
    params,
    network,
    shown,
    message: computed(() => loadError.value || message.value),
    isDialogOpen,
    isDone: computed(() => phase.value === 'sent'),
    isBusy: computed(() => ['sending', 'sent'].includes(phase.value)),
    isBlocked: computed(
      () =>
        ['sending', 'sent'].includes(phase.value) ||
        (!shown.value && !loadError.value),
    ),
    sendTitle: computed(() => {
      if (loadError.value) return 'Try again';
      return phase.value === 'unknown'
        ? 'Send the same again'
        : 'Confirm and send';
    }),
    /** going back would invite another transaction for the same payment */
    backTitle: computed(() => (phase.value === 'unknown' ? 'Close' : 'Back')),
    send,
    back: () => {
      if (!['ready', 'unknown'].includes(phase.value)) return;
      router.go(phase.value === 'unknown' ? -2 : -1);
    },
  };
};
