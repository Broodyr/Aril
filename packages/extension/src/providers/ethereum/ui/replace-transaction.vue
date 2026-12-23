<template>
  <teleport to="body">
    <div class="speed-up" @click.self="close">
      <div class="speed-up__dialog">
        <h3>{{ isCancel ? 'Cancel transaction' : 'Speed up transaction' }}</h3>
        <p v-if="isCancel" class="speed-up__intro">
          Sends 0 {{ network.currencyName }} to yourself in its place, at a
          higher fee. This isn't guaranteed: if the original goes through first,
          it stands.
        </p>
        <p v-else class="speed-up__intro">
          Sends the same transaction again at a higher fee. Only one of the two
          can go through.
        </p>

        <p v-if="isLoading" class="speed-up__note">Loading the transaction…</p>
        <p v-else-if="loadError" class="speed-up__error">{{ loadError }}</p>

        <p v-else-if="unknownText" class="speed-up__unknown" role="alert">
          {{ unknownText }}
        </p>

        <template v-else-if="original && tiers">
          <p v-if="earlierPending" class="speed-up__note">
            An earlier transaction from this account is still waiting. This one
            can't go through before it, so speed that one up first.
          </p>
          <div class="speed-up__row">
            <span>Current max fee</span>
            <span>{{ toCoin(currentMaxFee) }}</span>
          </div>
          <div class="speed-up__tiers">
            <button
              v-for="tier in tierOrder"
              :key="tier"
              :class="{ selected: tier === selectedTier }"
              @click="selectedTier = tier"
            >
              {{ FeeDescriptions[tier].title }}
              <span>{{ toCoin(tierMaxFee(tier)) }}</span>
            </button>
          </div>

          <p v-if="refusal" class="speed-up__error">{{ refusal }}</p>
          <template v-else-if="plan">
            <div class="speed-up__row">
              <span>New max fee</span>
              <span>{{ toCoin(plan.maxNetworkFee) }}</span>
            </div>
            <p class="speed-up__note">
              The network usually charges less than the max.
            </p>
            <div
              v-if="!isCancel && plan.valueReduction > 0n"
              class="speed-up__row"
            >
              <span>Recipient gets</span>
              <span>{{ toCoin(plan.value) }}</span>
            </div>
            <label v-if="needsConsent || consent" class="speed-up__consent">
              <input v-model="consent" type="checkbox" />
              <span>
                Nothing else can pay this fee. Take it from what the recipient
                gets: {{ toCoin(plan.valueReduction) }} less.
              </span>
            </label>
          </template>
        </template>

        <p v-if="sendError && !isUnknown" class="speed-up__error">
          {{ sendError }}
        </p>

        <div class="speed-up__buttons">
          <base-button
            :title="isUnknown ? 'Close' : 'Back'"
            :click="close"
            :no-background="true"
            :disabled="isSending || isBusy"
          />
          <base-button :title="sendTitle" :click="send" :disabled="!canSend" />
        </div>
      </div>
    </div>
  </teleport>
</template>

<script setup lang="ts">
import { computed, onMounted, PropType, ref, toRaw } from 'vue';
import Web3Eth from 'web3-eth';
import { bufferToHex, fromBase } from '@enkryptcom/utils';
import { EnkryptAccount } from '@enkryptcom/types';
import BaseButton from '@action/components/base-button/index.vue';
import ActivityState from '@/libs/activity-state';
import { formatFloatingPointValue } from '@/libs/utils/number-formatter';
import { Activity, ActivityStatus } from '@/types/activity';
import { GasPriceTypes } from '@/providers/common/types';
import { EvmNetwork } from '../types/evm-network';
import type EvmAPI from '../libs/api';
import Transaction from '../libs/transaction';
import { FeeDescriptions } from '../libs/transaction/gas-utils';
import { portfolioCache } from '@/libs/portfolio';
import { useDelivery } from '@/providers/common/ui/verify-transaction/use-delivery';
import type { Outcome } from '@/providers/common/libs/send/broadcast';
import { broadcastEvm } from '../libs/broadcast';
import {
  buildReplacement,
  cancelGas,
  FeeFields,
  isRefusal,
  maxPricePerGas,
  originalFromRpc,
  originalFromSigned,
  OriginalTx,
  planReplacement,
  replacementFees,
} from '../libs/transaction/replace';
import { TransactionSigner } from './libs/signer';

const props = defineProps({
  activity: { type: Object as PropType<Activity>, required: true },
  network: { type: Object as PropType<EvmNetwork>, required: true },
  account: { type: Object as PropType<EnkryptAccount>, required: true },
  isCancel: { type: Boolean, default: false },
});
const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'replaced'): void;
}>();

const tierOrder = [
  GasPriceTypes.ECONOMY,
  GasPriceTypes.REGULAR,
  GasPriceTypes.FAST,
  GasPriceTypes.FASTEST,
];

const isLoading = ref(true);
const loadError = ref('');
const sendError = ref('');
const isSending = ref(false);
const { isUnknown, isBusy, unknownText, start, again } = useDelivery();
const earlierPending = ref(false);
const original = ref<OriginalTx | null>(null);
const tiers = ref<Record<GasPriceTypes, FeeFields> | null>(null);
const selectedTier = ref(GasPriceTypes.FAST);
const balance = ref(0n);
const l1Fee = ref(0n);
const cancelGasLimit = ref(0n);
const consent = ref(false);

const web3 = new Web3Eth(props.network.node);
const chainId = BigInt(props.network.chainID);
const from = props.activity.from;

const toCoin = (wei: bigint) =>
  `${
    formatFloatingPointValue(fromBase(wei.toString(), props.network.decimals))
      .value
  } ${props.network.currencyName}`;

const currentMaxFee = computed(() =>
  original.value
    ? original.value.gasLimit * maxPricePerGas(original.value.fees)
    : 0n,
);
const gasLimitFor = () =>
  props.isCancel ? cancelGas(cancelGasLimit.value) : original.value!.gasLimit;
const tierMaxFee = (tier: GasPriceTypes) =>
  gasLimitFor() *
    maxPricePerGas(replacementFees(original.value!.fees, tiers.value![tier])) +
  l1Fee.value;

const result = computed(() => {
  if (!original.value || !tiers.value) return null;
  return planReplacement({
    original: original.value,
    from,
    isCancel: props.isCancel,
    market: tiers.value[selectedTier.value],
    balance: balance.value,
    l1Fee: l1Fee.value,
    cancelGasLimit: cancelGasLimit.value,
    reduceValue: consent.value,
    coin: props.network.currencyName,
  });
});
const refusal = computed(() =>
  result.value && isRefusal(result.value) ? result.value.refused : '',
);
const plan = computed(() =>
  result.value && !isRefusal(result.value) ? result.value.plan : null,
);
const needsConsent = computed(
  () =>
    !!result.value && !isRefusal(result.value) && !!result.value.needsConsent,
);
const sendTitle = computed(() => {
  if (isSending.value || isBusy.value) return 'Sending…';
  if (isUnknown.value) return 'Send the same again';
  return props.isCancel ? 'Cancel transaction' : 'Speed up';
});
const canSend = computed(
  () =>
    (isUnknown.value || (!!plan.value && !needsConsent.value)) &&
    !isSending.value &&
    !isBusy.value,
);

const loadOriginal = async (): Promise<OriginalTx | null> => {
  if (props.activity.signedTx)
    return originalFromSigned(props.activity.signedTx, chainId);
  const found = await web3.getTransaction(props.activity.transactionHash);
  return found ? originalFromRpc(found as any) : null;
};

onMounted(async () => {
  try {
    const api = (await props.network.api()) as EvmAPI;
    const nonce = props.activity.nonce!;
    if (await api.isNonceUsed(from, nonce)) {
      loadError.value =
        'This transaction has already gone through, or another one took its place.';
      return;
    }
    const found = await loadOriginal();
    if (!found || found.nonce !== BigInt(nonce)) {
      loadError.value =
        "Couldn't find this transaction's details. The network may have dropped it.";
      return;
    }
    const mined = await web3.getTransactionCount(from.toLowerCase(), 'latest');
    earlierPending.value = BigInt(mined) < found.nonce;
    const hex = (n: bigint) => `0x${n.toString(16)}` as `0x${string}`;
    const pricing = new Transaction(
      {
        from: from as `0x${string}`,
        to: (props.isCancel ? from : found.to) as `0x${string}` | undefined,
        value: props.isCancel ? '0x0' : hex(found.value),
        data: (props.isCancel ? '0x' : found.data) as `0x${string}`,
        nonce: hex(found.nonce),
        chainId: props.network.chainID,
      },
      web3,
    );
    if (props.isCancel)
      cancelGasLimit.value = BigInt(await pricing.estimateGas().catch(() => 0));
    pricing.tx.gasLimit = hex(
      props.isCancel ? cancelGas(cancelGasLimit.value) : found.gasLimit,
    );
    const [tierFees, bal] = await Promise.all([
      pricing.getTierFees(),
      web3.getBalance(from),
    ]);
    balance.value = BigInt(bal);
    original.value = found;
    tiers.value = tierFees;
    // The L1 fee depends on the transaction's size, not its L2 fee.
    const sized = planReplacement({
      original: found,
      from,
      isCancel: props.isCancel,
      market: tierFees[GasPriceTypes.FAST],
      balance: 2n ** 255n,
      l1Fee: 0n,
      cancelGasLimit: cancelGasLimit.value,
      reduceValue: true,
      coin: '',
    });
    if (!isRefusal(sized))
      l1Fee.value = BigInt(
        (
          await pricing.getOPfees(
            buildReplacement(sized.plan, found.nonce, chainId),
          )
        ).toString(),
      );
  } catch (e: any) {
    original.value = null;
    loadError.value = `Couldn't load this transaction. ${e?.message ?? e}`;
  } finally {
    isLoading.value = false;
  }
});

const close = () => {
  if (isSending.value || isBusy.value) return;
  // the list has a new entry
  if (isUnknown.value) emit('replaced');
  emit('close');
};

const explain = (message: string) => {
  const m = message.toLowerCase();
  if (m.includes('underpriced'))
    return 'The network wants a higher fee to replace it. Pick a faster fee.';
  if (m.includes('nonce too low'))
    return 'The original has already gone through.';
  if (m.includes('insufficient funds'))
    return `Not enough ${props.network.currencyName} to pay this fee.`;
  return message;
};

const onOutcome = (outcome: Outcome) => {
  if (outcome.kind === 'refused')
    sendError.value = `Not sent. ${explain(outcome.reason)}`;
  if (outcome.kind !== 'accepted') return;
  emit('replaced');
  emit('close');
};

const send = async () => {
  if (isUnknown.value) return again();
  if (!canSend.value || !plan.value || !original.value) return;
  isSending.value = true;
  sendError.value = '';
  try {
    const unsigned = buildReplacement(
      plan.value,
      original.value.nonce,
      chainId,
    );
    const signed = await TransactionSigner({
      account: props.account,
      network: props.network,
      payload: unsigned,
    });
    const signedTx = bufferToHex(signed.serialize());
    const hash = bufferToHex(signed.hash());
    const old: Activity = JSON.parse(JSON.stringify(toRaw(props.activity)));
    const owner = {
      address: props.network.displayAddress(props.account.address),
      network: props.network.name,
    };
    await start(
      {
        hash,
        broadcast: mayBeOut =>
          broadcastEvm(props.network, signedTx, hash, mayBeOut),
        after: async ({ kind }) => {
          portfolioCache.forget(props.network.name, props.account.address);
          // If the original wins after all, the activity screen sees its
          // receipt and shows it as sent; this one then reads "Replaced". As
          // long as this one's outcome is unknown, both are pending.
          if (kind === 'accepted')
            await new ActivityState().updateActivity(
              { ...old, status: ActivityStatus.dropped, replaced: true },
              owner,
            );
        },
      },
      {
        ...old,
        timestamp: Date.now(),
        signedTx,
        replaced: undefined,
        rawInfo: undefined,
        ...(props.isCancel
          ? {
              to: from,
              value: '0',
              isIncoming: false,
              isSelfTransfer: true,
              isCancel: true,
              token: {
                name: props.network.name_long,
                symbol: props.network.currencyName,
                decimals: props.network.decimals,
                icon: props.network.icon,
                price: null,
              },
            }
          : plan.value.valueReduction > 0n
            ? { value: plan.value.value.toString() }
            : {}),
      },
      owner,
      onOutcome,
    );
  } catch (e: any) {
    const message = e?.error?.message ?? e?.message ?? String(e);
    sendError.value = `Not sent. ${explain(message)}`;
  } finally {
    isSending.value = false;
  }
};
</script>

<style lang="less" scoped>
@import '@action/styles/theme.less';
@import '@action/styles/speed-up-dialog.less';
</style>
