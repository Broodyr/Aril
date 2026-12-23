import { computed, onUnmounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { fromBase } from '@enkryptcom/utils';
import { EnkryptAccount } from '@enkryptcom/types';
import type { AccountsHeaderData } from '@action/types/account';
import type { ToTokenData } from '@action/types/token';
import { routes as RouterNames } from '@/ui/action/router';
import type { BaseNetwork } from '@/types/base-network';
import type { MarketRef, Price } from '@/libs/market-data/types';
import { fillPrices, worth } from '@/libs/market-data/prices';
import { formatFloatingPointValue } from '@/libs/utils/number-formatter';
import RecentlySentAddressesState from '@/libs/recently-sent-addresses';
import { trackSendEvents } from '@/libs/metrics';
import { SendEventType } from '@/libs/metrics/types';
import { GasPriceTypes } from '@/providers/common/types';
import {
  SendRules,
  SendState,
  SendToken,
} from '@/providers/common/libs/send/send-state';

type ShownToken = SendToken & {
  name: string;
  icon: string;
  price?: Price;
  market?: MarketRef;
};

/** What every confirm screen gets, beside the transaction itself. */
export interface ConfirmParams {
  fromAddress: string;
  fromAddressName: string;
  /** the name that led to the recipient */
  toName?: string;
  /** the token's looks; how much of it is sent is in the transaction */
  token: Omit<ToTokenData, 'amount' | 'valueUSD'>;
}

/**
 * Fork: a send screen's part of the send state (libs/send/send-state.ts): it
 * follows the state, opens and closes the lists, and passes what is on screen
 * when Send is pressed on to the confirm screen.
 */
export const useSend = <Token extends ShownToken, Terms>(
  rules: SendRules<Token, Terms>,
  {
    network,
    accountInfo,
    ...start
  }: {
    network: BaseNetwork;
    accountInfo: () => AccountsHeaderData;
    to?: string;
    tokenId?: string;
    isMax?: boolean;
    tier?: GasPriceTypes;
  },
) => {
  const route = useRoute();
  const router = useRouter();
  trackSendEvents(SendEventType.SendOpen, { network: network.name });

  const version = ref(0);
  const state = new SendState<Token, Terms>(rules, () => version.value++, {
    ...start,
    from: accountInfo().selectedAccount?.address ?? '',
  });
  onUnmounted(() => state.stop());
  const view = computed(() => {
    void version.value;
    return state.view();
  });

  // prices come when they come; nothing waits for them
  watch(
    () => view.value.tokens,
    (tokens, before) => {
      if (tokens.length && tokens !== before)
        fillPrices(tokens).then(() => version.value++);
    },
    { immediate: true },
  );

  /** the lists and dialogs that are open */
  const open = reactive({ from: false, to: false, token: false, fee: false });

  const recentlySentAddresses = new RecentlySentAddressesState();
  let isLeaving = false;
  /** Everything is read at once: what changes after the press doesn't count. */
  const confirm = async (transaction: object) => {
    const { from, recipient, token } = view.value;
    const account = accountInfo().activeAccounts.find(
      ({ address }) => address === from,
    ) as EnkryptAccount;
    if (isLeaving || !token || !account) return;
    isLeaving = true;
    const params: ConfirmParams = {
      fromAddress: account.address,
      fromAddressName: account.name,
      toName: recipient.name,
      token: {
        decimals: token.decimals,
        icon: token.icon,
        symbol: token.symbol || 'unknown',
        name: token.name || '',
        price: token.price ?? null,
      },
    };
    const txData = Buffer.from(
      JSON.stringify({ ...params, ...transaction }),
      'utf8',
    ).toString('base64');
    if (recipient.address)
      await recentlySentAddresses
        .addRecentlySentAddress(network, recipient.address)
        .catch(console.error);
    await router.push({
      name: RouterNames.verify.name,
      query: { id: route.params.id as string, txData },
    });
  };

  return {
    state,
    view,
    open,
    /** what the network has to say about this send couldn't be looked up */
    canRetry: computed(() => view.value.isComplete && !!view.value.termsError),
    confirm,
    close: () => {
      trackSendEvents(SendEventType.SendDecline, { network: network.name });
      router.go(-1);
    },
    selectFrom: (address: string) => {
      open.from = false;
      state.setFrom(address);
    },
    selectTo: (address: string) => {
      open.to = false;
      state.setRecipient(network.displayAddress(address));
    },
    selectToken: (token: Token) => {
      open.token = false;
      state.setToken(token);
    },
    selectTier: (tier: GasPriceTypes) => {
      open.fee = false;
      state.setTier(tier);
    },
    /** what the amount field shows: what was entered, or what Max comes to */
    fieldOf: (amount: bigint | undefined) => {
      const { isMax, amountText, token } = view.value;
      if (!isMax) return amountText;
      return amount === undefined || !token
        ? ''
        : fromBase(amount.toString(), token.decimals);
    },
    titleOf: (amount: bigint | undefined) => {
      const { token } = view.value;
      if (!amount || !token) return 'Send';
      const { value } = formatFloatingPointValue(
        fromBase(amount.toString(), token.decimals),
      );
      return `Send ${value} ${token.symbol}`;
    },
  };
};

/** A token with an amount of it, for the confirm screen. */
export const withAmount = (
  token: ConfirmParams['token'],
  amount: bigint,
): ToTokenData => ({
  ...token,
  amount: amount.toString(),
  valueUSD:
    worth(fromBase(amount.toString(), token.decimals), token.price) ?? null,
});
