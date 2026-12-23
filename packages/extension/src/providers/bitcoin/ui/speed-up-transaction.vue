<template>
  <teleport to="body">
    <div class="speed-up" @click.self="close">
      <div class="speed-up__dialog">
        <h3>{{ isCancel ? 'Cancel transaction' : 'Speed up transaction' }}</h3>
        <p v-if="isCancel" class="speed-up__intro">
          Sends these coins back to your own address instead, at a higher fee.
          This isn't guaranteed: if the original confirms first, it stands.
        </p>
        <p v-else-if="activity.isSelfTransfer" class="speed-up__intro">
          Replaces this transaction with the same coins at a higher fee. They
          still come back to you.
        </p>
        <p v-else class="speed-up__intro">
          Replaces this send with the same coins at a higher fee. The original
          transaction won't confirm if this one does.
        </p>

        <p v-if="isLoading" class="speed-up__note">Loading the transaction…</p>
        <p v-else-if="loadError" class="speed-up__error">{{ loadError }}</p>

        <p v-else-if="unknownText" class="speed-up__unknown" role="alert">
          {{ unknownText }}
        </p>

        <template v-else-if="tx">
          <div class="speed-up__row">
            <span>Current fee</span>
            <span>{{ toCoin(tx.fee) }} ({{ currentRate }} sat/vB)</span>
          </div>
          <div class="speed-up__row speed-up__rate">
            <label for="speed-up-rate">New fee rate</label>
            <div>
              <input
                id="speed-up-rate"
                v-model="rateInput"
                type="number"
                inputmode="decimal"
                min="0"
                step="any"
              />
              <span>sat/vB</span>
            </div>
          </div>
          <p v-if="networkRates" class="speed-up__note">
            Network now: {{ networkRates }} sat/vB
          </p>
          <p v-if="coinsUnchecked" class="speed-up__note">
            Couldn't check your other coins for runes and inscriptions, so this
            can't add any of them.
          </p>

          <p v-if="refusal" class="speed-up__error">{{ refusal }}</p>
          <template v-else-if="plan">
            <div class="speed-up__row">
              <span>New fee</span>
              <span>{{ toCoin(plan.fee) }}</span>
            </div>
            <div v-if="paysBackToSelf" class="speed-up__row">
              <span>Back to you</span>
              <span>{{ toCoin(plan.outputs[0].value) }}</span>
            </div>
            <template v-else>
              <div class="speed-up__row">
                <span>Recipient gets</span>
                <span>{{ toCoin(recipientAmount) }}</span>
              </div>
              <div class="speed-up__row">
                <span>Change back to you</span>
                <span>{{ plan.change ? toCoin(plan.change) : 'None' }}</span>
              </div>
            </template>
            <p v-if="plan.addedCoins" class="speed-up__note">
              Also spends {{ plan.addedCoins }} more of your coins, because the
              change can't cover this fee.
            </p>
            <label v-if="needsConsent || consent" class="speed-up__consent">
              <input v-model="consent" type="checkbox" />
              <span>
                Nothing else can pay this fee. Take it from what the recipient
                gets: {{ toCoin(plan.recipientReduction) }} less.
              </span>
            </label>
            <label v-if="oddFee" class="speed-up__consent odd-fee">
              <input v-model="isFeeAccepted" type="checkbox" />
              <span>{{ oddFee }} Use this fee anyway.</span>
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
import { fromBase } from '@enkryptcom/utils';
import { EnkryptAccount } from '@enkryptcom/types';
import BaseButton from '@action/components/base-button/index.vue';
import ActivityState from '@/libs/activity-state';
import { formatFloatingPointValue } from '@/libs/utils/number-formatter';
import { Activity, ActivityStatus } from '@/types/activity';
import { GasPriceTypes } from '@/providers/common/types';
import type BitcoinAPI from '../libs/api';
import { forgetHDScan, markHDAddressUsed } from '../libs/hd-account';
import { isAssetSplitTx } from '../libs/asset-coins';
import {
  currentFeeRate,
  isRefusal,
  loadSpareCoins,
  OwnAddress,
  planCancel,
  planSpeedUp,
  speedUpRefusal,
} from '../libs/speed-up';
import { checkFee } from '../libs/fee-check';
import { forgetSpend, noteSpend } from '../libs/spent-coins';
import { BitcoinNetwork } from '../types/bitcoin-network';
import { HaskoinTxType, HaskoinUnspentType } from '../types';
import { portfolioCache } from '@/libs/portfolio';
import { useDelivery } from '@/providers/common/ui/verify-transaction/use-delivery';
import type { Outcome } from '@/providers/common/libs/send/broadcast';
import { TransactionSigner } from './libs/signer';

const props = defineProps({
  activity: { type: Object as PropType<Activity>, required: true },
  network: { type: Object as PropType<BitcoinNetwork>, required: true },
  account: { type: Object as PropType<EnkryptAccount>, required: true },
  isCancel: { type: Boolean, default: false },
});
const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'replaced'): void;
}>();

const isLoading = ref(true);
const loadError = ref('');
const sendError = ref('');
const isSending = ref(false);
const { isUnknown, isBusy, unknownText, start, again } = useDelivery();
const tx = ref<HaskoinTxType | null>(null);
const own = ref(new Map<string, OwnAddress>());
const spareCoins = ref<HaskoinUnspentType[]>([]);
const coinsUnchecked = ref(false);
const nextChange = ref<{ address: string; path?: any }>({ address: '' });
const returnAddress = ref('');
const rates = ref<Record<GasPriceTypes, number> | null>(null);
const rateInput = ref('');
const consent = ref(false);

const toCoin = (sats: number) =>
  `${
    formatFloatingPointValue(fromBase(String(sats), props.network.decimals))
      .value
  } ${props.network.currencyName}`;

const currentRate = computed(() =>
  tx.value ? currentFeeRate(tx.value).toFixed(2) : '',
);
const networkRates = computed(() =>
  rates.value
    ? `fastest ${rates.value[GasPriceTypes.FASTEST]}, economy ${
        rates.value[GasPriceTypes.ECONOMY]
      }`
    : '',
);
const feeRate = computed(() => {
  const rate = Number(rateInput.value);
  return rateInput.value !== '' && Number.isFinite(rate) && rate > 0
    ? rate
    : null;
});
const dust = computed(() =>
  Math.round(props.network.dust * 10 ** props.network.decimals),
);
// Speeding up a Cancel (or any payment to yourself) has no recipient to protect.
const paysBackToSelf = computed(
  () => props.isCancel || !!props.activity.isSelfTransfer,
);
const result = computed(() => {
  if (!tx.value || feeRate.value === null) return null;
  if (paysBackToSelf.value)
    return planCancel({
      tx: tx.value,
      own: own.value,
      returnAddress: returnAddress.value,
      feeRate: feeRate.value,
      dust: dust.value,
    });
  return planSpeedUp({
    tx: tx.value,
    own: own.value,
    spareCoins: spareCoins.value,
    nextChange: nextChange.value,
    feeRate: feeRate.value,
    dust: dust.value,
    reduceRecipient: consent.value,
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
/** the rate the field starts with, which is the wallet's own choice */
const suggestedRate = ref(0);
const oddFee = computed(() => {
  if (!plan.value || feeRate.value === null) return '';
  const paid = paysBackToSelf.value
    ? plan.value.outputs[0].value
    : recipientAmount.value;
  return checkFee(
    {
      rate: feeRate.value,
      fastest: rates.value?.[GasPriceTypes.FASTEST],
      fee: plan.value.fee,
      amount: paid,
      isShareChecked: feeRate.value > suggestedRate.value,
    },
    props.network,
  );
});
const acceptedFee = ref('');
const isFeeAccepted = computed({
  get: () => acceptedFee.value === oddFee.value || !oddFee.value,
  set: isAccepted => {
    acceptedFee.value = isAccepted ? oddFee.value : '';
  },
});
const recipientAmount = computed(() => {
  if (!plan.value) return 0;
  const change = plan.value.change;
  return plan.value.outputs.reduce((sum, o) => sum + o.value, 0) - change;
});
const sendTitle = computed(() => {
  if (isSending.value || isBusy.value) return 'Sending…';
  if (isUnknown.value) return 'Send the same again';
  return props.isCancel ? 'Cancel transaction' : 'Speed up';
});
const canSend = computed(
  () =>
    (isUnknown.value ||
      (!!plan.value && !needsConsent.value && isFeeAccepted.value)) &&
    !isSending.value &&
    !isBusy.value,
);

onMounted(async () => {
  try {
    const api = (await props.network.api()) as BitcoinAPI;
    const found = await api.getTransaction(props.activity.transactionHash);
    if (!found) {
      loadError.value =
        "The network doesn't know this transaction. It may have been dropped or replaced already.";
      return;
    }
    const scan = await api.getHDScan(props.account);
    own.value = new Map(
      scan.addresses.map(a => [
        a.address,
        { path: a.path, publicKey: a.publicKey },
      ]),
    );
    const staticRefusal = speedUpRefusal(found, own.value);
    if (staticRefusal) {
      loadError.value = staticRefusal;
      return;
    }
    // Fork (WP11): the fee would come from the end of the transaction, which
    // in a split can hold an inscription.
    if (await isAssetSplitTx(props.network.name, found.txid)) {
      loadError.value =
        "This transaction keeps inscriptions or runes in outputs of their own. Replacing it here could hand one to the miners as fee, so it can't be sped up or cancelled. It pays only your own addresses: wait for it to confirm.";
      return;
    }
    // A replacement back to yourself only ever spends the original's own coins.
    if (!paysBackToSelf.value) {
      const spare = await loadSpareCoins(found, () =>
        api.getUTXOs(props.account.address),
      );
      spareCoins.value = spare ?? [];
      coinsUnchecked.value = spare === null;
    }
    nextChange.value = await api.getChangeAddress(props.account.address);
    returnAddress.value = await api.getReceiveAddress(props.account.address);
    rates.value = await props.network.feeHandler().catch(() => null);
    const floor = Math.ceil(currentFeeRate(found)) + 1;
    suggestedRate.value = Math.max(
      rates.value?.[GasPriceTypes.FASTEST] ?? 0,
      floor,
    );
    rateInput.value = String(suggestedRate.value);
    tx.value = found;
  } catch (e: any) {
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

const onOutcome = (outcome: Outcome) => {
  if (outcome.kind === 'refused')
    sendError.value = `Not sent. ${outcome.reason}`;
  if (outcome.kind !== 'accepted') return;
  emit('replaced');
  emit('close');
};

const send = async () => {
  if (isUnknown.value) return again();
  if (!canSend.value || !plan.value) return;
  isSending.value = true;
  sendError.value = '';
  try {
    const { inputs, outputs, newChangePath, recipientReduction } = plan.value;
    const sentTo = outputs[0].address;
    const sentValue = outputs[0].value;
    const signed = await TransactionSigner({
      account: props.account,
      network: props.network,
      payload: { inputs, outputs },
    });
    const api = (await props.network.api()) as BitcoinAPI;
    const raw = signed.toHex();
    const hash = signed.getId();
    const original: Activity = JSON.parse(
      JSON.stringify(toRaw(props.activity)),
    );
    const owner = {
      address: props.network.displayAddress(props.account.address),
      network: props.network.name,
    };
    await start(
      {
        hash,
        broadcast: async mayBeOut => {
          await noteSpend(props.network.networkInfo.name, hash, inputs);
          return api.send(raw, hash, mayBeOut);
        },
        after: async ({ kind }) => {
          portfolioCache.forget(props.network.name, props.account.address);
          forgetHDScan(props.account, props.network.networkInfo);
          if (kind === 'refused')
            return forgetSpend(props.network.networkInfo.name, hash);
          if (newChangePath)
            await markHDAddressUsed(
              props.account,
              props.network.networkInfo,
              newChangePath,
            );
          // As long as the outcome is unknown, both are pending.
          if (kind === 'accepted')
            await new ActivityState().updateActivity(
              { ...original, status: ActivityStatus.dropped, replaced: true },
              owner,
            );
        },
      },
      {
        ...original,
        timestamp: Date.now(),
        replaces: [original.transactionHash, ...(original.replaces ?? [])],
        ...(paysBackToSelf.value
          ? {
              to: sentTo,
              value: String(sentValue),
              isSelfTransfer: true,
              isCancel: props.isCancel || original.isCancel,
            }
          : {
              value: (
                BigInt(original.value) - BigInt(recipientReduction)
              ).toString(),
            }),
      },
      owner,
      onOutcome,
    );
  } catch (e: any) {
    sendError.value = `Not sent. ${e?.message ?? e?.error?.message ?? e}`;
  } finally {
    isSending.value = false;
  }
};
</script>

<style lang="less" scoped>
@import '@action/styles/theme.less';
@import '@action/styles/speed-up-dialog.less';
</style>
